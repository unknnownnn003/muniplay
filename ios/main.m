#ifdef __APPLE__
#if __has_include(<UIKit/UIKit.h>)
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#else
#import "Declarations.h"
#endif
#endif

@interface PlayerDelegate : NSObject <UIApplicationDelegate, WKNavigationDelegate>
@property(nonatomic, strong) UIWindow *window;
@end

@implementation PlayerDelegate
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)web {
    web.navigationDelegate = 0;
    NSURL *fallback = [[NSBundle mainBundle] URLForResource:@"lite" withExtension:@"html"];
    [web loadFileURL:fallback allowingReadAccessToURL:[fallback URLByDeletingLastPathComponent]];
}

- (BOOL)application:(UIApplication *)app didFinishLaunchingWithOptions:(NSDictionary *)options {
    CGRect bounds = [[UIScreen mainScreen] bounds];
    self.window = [[UIWindow alloc] initWithFrame:bounds];
    UIViewController *controller = [UIViewController new];
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.allowsInlineMediaPlayback = 1;
    config.mediaTypesRequiringUserActionForPlayback = 0;
    WKWebView *web = [[WKWebView alloc] initWithFrame:bounds configuration:config];
    web.scrollView.bounces = 0;
    web.scrollView.contentInsetAdjustmentBehavior = 2;
    controller.view = web;
    self.window.rootViewController = controller;
    [self.window makeKeyAndVisible];
    NSURL *page = [[NSBundle mainBundle] URLForResource:@"index" withExtension:@"html"];
    web.navigationDelegate = self;
    [web loadFileURL:page allowingReadAccessToURL:[page URLByDeletingLastPathComponent]];
    return 1;
}
@end

int main(int argc, char **argv) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, 0, NSStringFromClass([PlayerDelegate class]));
    }
}
