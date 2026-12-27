typedef _Bool BOOL;
typedef struct CGRect { struct { double x,y; } origin; struct { double width,height; } size; } CGRect;
@class NSString, NSDictionary, NSURL, UIApplication;
@protocol UIApplicationDelegate
@end
// Match the arm64 root object layout so subclass ivars start after isa.
__attribute__((objc_root_class))
@interface NSObject {
    Class isa;
}
+ (id)alloc;
+ (id)new;
+ (Class)class;
@end
@interface NSURL : NSObject
- (NSURL *)URLByDeletingLastPathComponent;
@end
@protocol WKNavigationDelegate
@end
@interface NSBundle : NSObject
+ (NSBundle *)mainBundle;
- (NSURL *)URLForResource:(NSString *)name withExtension:(NSString *)ext;
@end
@interface UIScreen : NSObject
+ (UIScreen *)mainScreen;
- (CGRect)bounds;
@end
@interface UIView : NSObject
- (instancetype)initWithFrame:(CGRect)frame;
@end
@interface UIViewController : NSObject
@property(nonatomic,strong) UIView *view;
@end
@interface UIWindow : UIView
@property(nonatomic,strong) UIViewController *rootViewController;
- (void)makeKeyAndVisible;
@end
@interface UIScrollView : UIView
@property(nonatomic) BOOL bounces;
@property(nonatomic) long contentInsetAdjustmentBehavior;
@end
@interface WKWebViewConfiguration : NSObject
@property(nonatomic) BOOL allowsInlineMediaPlayback;
@property(nonatomic) unsigned long mediaTypesRequiringUserActionForPlayback;
@end
@interface WKWebView : UIView
@property(nonatomic,weak) id<WKNavigationDelegate> navigationDelegate;
@property(nonatomic,readonly) UIScrollView *scrollView;
- (instancetype)initWithFrame:(CGRect)frame configuration:(WKWebViewConfiguration *)config;
- (id)loadFileURL:(NSURL *)url allowingReadAccessToURL:(NSURL *)access;
@end
extern int UIApplicationMain(int, char **, NSString *, NSString *);
extern NSString *NSStringFromClass(Class);
