#import <UIKit/UIKit.h>
#import <Security/Security.h>
#include <string>

static NSDictionary *sessionQuery() {
    return @{(id)kSecClass:(id)kSecClassGenericPassword,
        (id)kSecAttrService:@"me.lenlu.bm.session", (id)kSecAttrAccount:@"staff"};
}
bool saveIOSSession(const char *value) {
    NSMutableDictionary *query = [NSMutableDictionary dictionaryWithDictionary:sessionQuery()];
    OSStatus status = SecItemDelete((__bridge CFDictionaryRef)query);
    if (status != errSecSuccess && status != errSecItemNotFound) return false;
    if (!*value) return true;
    query[(id)kSecAttrAccessible] = (id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly;
    query[(id)kSecValueData] = [NSData dataWithBytes:value length:strlen(value)];
    return SecItemAdd((__bridge CFDictionaryRef)query, nullptr) == errSecSuccess;
}
std::string loadIOSSession() {
    NSMutableDictionary *query = [NSMutableDictionary dictionaryWithDictionary:sessionQuery()];
    query[(id)kSecReturnData] = @YES;
    CFTypeRef result = nullptr;
    if (SecItemCopyMatching((__bridge CFDictionaryRef)query,&result) != errSecSuccess) return {};
    NSData *bytes = (__bridge NSData *)result;
    std::string data((const char *)[bytes bytes], [bytes length]);
    CFRelease(result);
    return data;
}

void iosScanFeedback() {
    UIImpactFeedbackGenerator *tap = [[UIImpactFeedbackGenerator alloc]
        initWithStyle:UIImpactFeedbackStyleLight];
    [tap impactOccurred];
#if !__has_feature(objc_arc)
    [tap release];
#endif
}
