// The Electron reference process passes its own NSView to this test-only addon.
#import <AppKit/AppKit.h>
#include <node_api.h>
static napi_value readControls(napi_env env,napi_callback_info info) {
    size_t count=1,size=0;
    napi_value arg,result;
    void *bytes=NULL;
    napi_get_cb_info(env,info,&count,&arg,NULL,NULL);
    if(napi_get_buffer_info(env,arg,&bytes,&size)!=napi_ok || size!=sizeof(void *)){
        napi_throw_type_error(env,NULL,"Expected the reference NSView handle");
        return NULL;
    }
    NSView *view=(__bridge NSView *)(*(void **)bytes);
    NSWindow *window=view.window;
    NSWindowButton kinds[] = { NSWindowCloseButton, NSWindowMiniaturizeButton, NSWindowZoomButton };
    napi_create_array_with_length(env, 3, &result);
    for (uint32_t i = 0; i < 3; i++) {
        NSButton *button = [window standardWindowButton:kinds[i]];
        NSRect bounds = [button convertRect:button.bounds toView:view];
        double values[4] = {bounds.origin.x,
            view.isFlipped ? bounds.origin.y : view.bounds.size.height - NSMaxY(bounds),
            bounds.size.width, bounds.size.height};
        napi_value rect;
        napi_create_array_with_length(env, 4, &rect);
        for (uint32_t j = 0; j < 4; j++) {
            napi_value v;
            napi_create_double(env, values[j], &v);
            napi_set_element(env, rect, j, v);
        }
        napi_set_element(env, result, i, rect);
    }
    return result;
}
static napi_value initialize(napi_env env,napi_value exports) {
    napi_value fn;
    napi_create_function(env,"readControls",NAPI_AUTO_LENGTH,readControls,NULL,&fn);
    napi_set_named_property(env,exports,"readControls",fn);
    return exports;
}
NAPI_MODULE(controls,initialize)
