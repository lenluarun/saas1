#import <Foundation/Foundation.h>
#import <TargetConditionals.h>
#if TARGET_OS_IOS
#import <UIKit/UIKit.h>
#endif
#import <Security/Security.h>
#include <string>

static NSDictionary *sessionQuery() {
    return @{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService:[@BM_APP_ID stringByAppendingString:@".session"], (__bridge id)kSecAttrAccount:@"staff"};
}
bool saveIOSSession(const char *value) {
    NSMutableDictionary *query = [NSMutableDictionary dictionaryWithDictionary:sessionQuery()];
    OSStatus status = SecItemDelete((__bridge CFDictionaryRef)query);
    if (status != errSecSuccess && status != errSecItemNotFound) return false;
    if (!*value) return true;
    query[(__bridge id)kSecAttrAccessible] = (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly;
    query[(__bridge id)kSecValueData] = [NSData dataWithBytes:value length:strlen(value)];
    return SecItemAdd((__bridge CFDictionaryRef)query, nullptr) == errSecSuccess;
}
std::string loadIOSSession() {
    NSMutableDictionary *query = [NSMutableDictionary dictionaryWithDictionary:sessionQuery()];
    query[(__bridge id)kSecReturnData] = @YES;
    CFTypeRef result = nullptr;
    if (SecItemCopyMatching((__bridge CFDictionaryRef)query,&result) != errSecSuccess) return {};
    NSData *bytes = (__bridge NSData *)result;
    std::string data((const char *)[bytes bytes], [bytes length]);
    CFRelease(result);
    return data;
}

#if TARGET_OS_IOS
bool iosExportCopy(const char *path) {
    if (@available(iOS 14.0, *)) {
        UIWindow *window = nil;
        for (UIScene *scene in [UIApplication sharedApplication].connectedScenes) {
            if (scene.activationState != UISceneActivationStateForegroundActive ||
                ![scene isKindOfClass:[UIWindowScene class]]) continue;
            for (UIWindow *w in ((UIWindowScene *)scene).windows) if (w.isKeyWindow) window = w;
        }
        UIViewController *root = window.rootViewController;
        while (root.presentedViewController) root = root.presentedViewController;
        if (!root || !root.view.window) return false;
        NSURL *file = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path]];
        UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc]
            initForExportingURLs:@[file] asCopy:YES];
        if (!picker) return false;
        [root presentViewController:picker animated:YES completion:nil];
#if !__has_feature(objc_arc)
        [picker release];
#endif
        return true;
    }
    return false;
}
void iosScanFeedback() {
    UIImpactFeedbackGenerator *tap = [[UIImpactFeedbackGenerator alloc]
        initWithStyle:UIImpactFeedbackStyleLight];
    [tap impactOccurred];
#if !__has_feature(objc_arc)
    [tap release];
#endif
}

#endif
