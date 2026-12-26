"""Python stdlib example. Supply a chart path. Replace choose() with a policy."""
import json
import subprocess
import sys
from pathlib import Path


def choose(obs):
    # Simple smoke policy. Emit a one-sample ground contact for approaching heads.
    ground = 0
    for tick in obs["ticks"]:
        if tick["frame"] >= obs["frame"] + 60 / obs["hz"]:
            break
        if tick["category"] in {"TAP", "EXTAP", "HOLD_HEAD", "SLIDE_HEAD", "FLICK"}:
            lane = int(tick["lane"] + tick["width"] / 2)
            ground |= 2 << (2 * lane)
    return {"ground": ground, "air": 0}


def request(proc, **msg):
    proc.stdin.write(json.dumps({"v": 1, **msg}) + "\n")
    proc.stdin.flush()
    reply = json.loads(proc.stdout.readline())
    if reply.get("v") != 1 or "error" in reply:
        raise RuntimeError(reply)
    return reply


if __name__ == "__main__":
    cli = Path(__file__).with_name("cli.mjs")
    with subprocess.Popen(["node", str(cli), "jsonl", sys.argv[1]],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          encoding="utf-8") as p:
        obs = request(p, op="reset", seed=42)
        while not obs["done"]:
            obs = request(p, op="step", index=obs["index"], actions=[choose(obs)])
        print(obs["index"], obs["score"], obs["counts"])
