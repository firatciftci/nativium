#import "SNPhotoPicker.h"

#import <dlfcn.h>
#import <objc/runtime.h>

@protocol SNPickerConfiguration <NSObject>
@property(nonatomic) NSInteger selectionLimit;
@property(nonatomic) NSInteger preferredAssetRepresentationMode;
@property(nonatomic, copy, nullable) id filter;
@end

@protocol SNPickerFilter <NSObject>
+ (id)imagesFilter;
+ (id)videosFilter;
+ (id)anyFilterMatchingSubfilters:(NSArray *)subfilters;
@end

@protocol SNPickerController <NSObject>
- (instancetype)initWithConfiguration:(id)configuration;
@property(nonatomic, weak, nullable) id delegate;
@end

@implementation SNPhotoPicker

+ (UIViewController *)pickerWithLimit:(NSInteger)limit images:(BOOL)images videos:(BOOL)videos delegate:(id)delegate {
  static Class configurationClass;
  static Class filterClass;
  static Class controllerClass;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    dlopen("/System/Library/Frameworks/PhotosUI.framework/PhotosUI", RTLD_NOW);
    configurationClass = NSClassFromString(@"PHPickerConfiguration");
    filterClass = NSClassFromString(@"PHPickerFilter");
    controllerClass = NSClassFromString(@"PHPickerViewController");
  });
  if (configurationClass == nil || filterClass == nil || controllerClass == nil) return nil;
  Protocol *protocol = objc_getProtocol("PHPickerViewControllerDelegate");
  if (protocol != NULL) class_addProtocol(object_getClass(delegate), protocol);
  id<SNPickerConfiguration> configuration = [[configurationClass alloc] init];
  configuration.selectionLimit = limit;
  configuration.preferredAssetRepresentationMode = 1;
  Class<SNPickerFilter> filters = filterClass;
  configuration.filter = images && videos ? [filters anyFilterMatchingSubfilters:@[ [filters imagesFilter], [filters videosFilter] ]]
                         : videos         ? [filters videosFilter]
                                          : [filters imagesFilter];
  id<SNPickerController> controller = [[controllerClass alloc] initWithConfiguration:configuration];
  controller.delegate = delegate;
  return (UIViewController *)controller;
}

@end
