#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>

// Inspect bounds for the isolated test PID only. No screen pixels, window
// titles, Accessibility access or user input are involved.
int main(int argc, const char *argv[]) {
    if (argc != 3) return 2;
    @autoreleasepool {
        pid_t pid = atoi(argv[1]);
        NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
        if (!app || pid <= 0) return 3;
        if (strcmp(argv[2],"quit")==0) return [app terminate] ? 0 : 4;
        NSArray *list = CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID));
        for (NSDictionary *info in list) {
            if ([info[(__bridge NSString *)kCGWindowOwnerPID] intValue]!=pid ||
                [info[(__bridge NSString *)kCGWindowLayer] intValue]!=0) continue;
            CGRect frame;
            if (CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)info[(__bridge NSString *)kCGWindowBounds],&frame)
                && frame.size.width>=800 && frame.size.height>=600) {
                printf("%.0f %.0f\n",frame.size.width,frame.size.height);
                return 0;
            }
        }
        return 1;
    }
}
