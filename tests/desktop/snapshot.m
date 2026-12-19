#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include <stdio.h>

// Read the application's own WKWebView only. This never uses screen capture
// permission or includes another app on the user's display.
void omx_snapshot(void *ptr, const char *target, uint64_t identifier) {
    WKWebView *view = (__bridge WKWebView *)ptr;
    NSString *path = [NSString stringWithUTF8String:target];
    WKSnapshotConfiguration *config = [WKSnapshotConfiguration new];
    config.afterScreenUpdates = NO;
    NSWindow *window = view.window;
    [view.superview displayIfNeeded];
    NSWindowButton kinds[] = { NSWindowCloseButton, NSWindowMiniaturizeButton, NSWindowZoomButton };
    NSMutableArray *controls = [NSMutableArray array];
    for (NSUInteger i = 0; i < 3; i++) {
        NSButton *button = [window standardWindowButton:kinds[i]];
        NSRect rect = [button convertRect:button.bounds toView:view];
        CGFloat y = view.isFlipped ? rect.origin.y : view.bounds.size.height - NSMaxY(rect);
        [controls addObject:@[@(rect.origin.x), @(y), @(rect.size.width), @(rect.size.height)]];
    }
    NSData *data = [NSJSONSerialization dataWithJSONObject:controls options:0 error:NULL];
    NSString *frames = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    [view takeSnapshotWithConfiguration:config completionHandler:^(NSImage *image,NSError *error) {
        BOOL ok = NO;
        if (image && !error) {
            CGImageRef cg = [image CGImageForProposedRect:NULL context:nil hints:nil];
            if (cg) {
                NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithCGImage:cg];
                NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
                ok = [png writeToFile:path atomically:YES];
            }
        }
        if (ok) {
            printf("OMX {\"id\":%llu,\"result\":{\"controls\":%s}}\n", identifier, frames.UTF8String);
        } else {
            printf("OMX {\"id\":%llu,\"error\":\"WKWebView snapshot failed\"}\n",identifier);
        }
        fflush(stdout);
    }];
}

// Invoke a View command inside this test application even when its window
// is hidden. This never sends keystrokes to the active desktop.
bool omx_view_menu(const char *name) {
    NSMenu *menu = [NSApp.mainMenu itemWithTitle:@"View"].submenu;
    if (!menu) return false;
    NSInteger index = [menu indexOfItemWithTitle:[NSString stringWithUTF8String:name]];
    if (index < 0 || ![menu itemAtIndex:index].enabled) return false;
    [menu performActionForItemAtIndex:index];
    return true;
}
