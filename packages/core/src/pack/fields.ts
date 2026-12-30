import { type PackReader, type PackWriter, corrupt } from './binary.js';

export interface Codec<T> {
  write(writer: PackWriter, value: T): void;
  read(reader: PackReader): T;
}

interface Optional<T> {
  kind: 'optional';
  codec: Codec<T>;
}

interface Omitted<T> {
  kind: 'omitted';
  value: T;
}

type Schema<T> = {
  [K in keyof T]-?: Omitted<T[K]> | ({} extends Pick<T, K>
    ? Optional<Exclude<T[K], undefined>>
    : Codec<T[K]>);
};

export const num: Codec<number> = {
  write: (writer, value) => writer.number(value),
  read: reader => reader.number(),
};

export const flag: Codec<boolean> = {
  write: (writer, value) => writer.byte(value ? 1 : 0),
  read(reader) {
    const value = reader.byte();
    if (value > 1) throw corrupt('invalid boolean');
    return value === 1;
  },
};

export const text: Codec<string> = {
  write(writer, value) {
    writer.uint(value.length);
    for (let i = 0; i < value.length; i++) writer.uint(value.charCodeAt(i));
  },
  read(reader) {
    const count = reader.count();
    let value = '';
    for (let i = 0; i < count; i++) {
      const codeUnit = reader.uint();
      if (codeUnit > 0xffff) throw corrupt('invalid string code unit');
      value += String.fromCharCode(codeUnit);
    }
    return value;
  },
};

export function choice<T extends string | number>(values: readonly T[]): Codec<T> {
  return {
    write(writer, value) {
      const index = values.indexOf(value);
      if (index < 0) throw new Error('Cannot encode an unknown chart pack enum value');
      writer.byte(index);
    },
    read(reader) {
      const index = reader.byte();
      if (index >= values.length) throw corrupt('invalid enum value');
      return values[index];
    },
  };
}

export function array<C extends readonly unknown[]>(
  codec: Codec<C[number]>,
  allocate: (length: number) => C & { [index: number]: C[number] },
  fixedLength?: C['length'],
): Codec<C> {
  return {
    write(writer, values) {
      if (fixedLength === undefined) writer.uint(values.length);
      for (const value of values) codec.write(writer, value);
    },
    read(reader) {
      const length = fixedLength ?? reader.count();
      const values = allocate(length);
      for (let i = 0; i < length; i++) values[i] = codec.read(reader);
      return values;
    },
  };
}

export function list<T>(codec: Codec<T>): Codec<T[]> {
  return array(codec, length => new Array<T>(length));
}

export function optional<T>(codec: Codec<T>): Optional<T> {
  return { kind: 'optional', codec };
}

export function omit<T>(value: T): Omitted<T> {
  return { kind: 'omitted', value };
}

export function record<T>(schema: Schema<T>): Codec<T> {
  const required: [string, Codec<unknown>][] = [];
  const optionals: [string, Codec<unknown>][] = [];
  const defaults: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(schema) as [string, Codec<unknown> | Optional<unknown> | Omitted<unknown>][]) {
    if (!('kind' in field)) required.push([key, field]);
    else if (field.kind === 'optional') optionals.push([key, field.codec]);
    else if (field.value !== undefined) defaults[key] = field.value;
  }
  if (optionals.length > 30) throw new Error('Too many optional chart pack fields');
  return {
    write(writer, value) {
      const row = value as Record<string, unknown>;
      for (const [key, field] of required) field.write(writer, row[key]);
      if (!optionals.length) return;
      let defined = 0;
      let explicitUndefined = 0;
      for (let i = 0; i < optionals.length; i++) {
        const key = optionals[i][0];
        if (row[key] !== undefined) defined |= 1 << i;
        else if (Object.prototype.hasOwnProperty.call(row, key)) explicitUndefined |= 1 << i;
      }
      writer.uint(defined * 2 + Number(explicitUndefined !== 0));
      if (explicitUndefined) writer.uint(explicitUndefined);
      for (let i = 0; i < optionals.length; i++) {
        const [key, field] = optionals[i];
        if (defined & (1 << i)) field.write(writer, row[key]);
      }
    },
    read(reader) {
      const row = { ...defaults };
      for (const [key, field] of required) row[key] = field.read(reader);
      if (optionals.length) {
        const flags = reader.uint();
        const defined = Math.floor(flags / 2);
        const explicitUndefined = flags % 2 ? reader.uint() : 0;
        const limit = 2 ** optionals.length;
        if (defined >= limit || explicitUndefined >= limit || (defined & explicitUndefined)) {
          throw corrupt('invalid optional field flags');
        }
        for (let i = 0; i < optionals.length; i++) {
          const [key, field] = optionals[i];
          const bit = 1 << i;
          if (defined & bit) row[key] = field.read(reader);
          else if (explicitUndefined & bit) row[key] = undefined;
        }
      }
      return row as T;
    },
  };
}
