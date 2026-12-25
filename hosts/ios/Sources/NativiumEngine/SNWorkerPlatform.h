#pragma once

#import "SNEngine.h"

#include <NativiumCore/nativium_workers.hpp>

#include <memory>

@interface SNManualRedirects : NSObject <NSURLSessionTaskDelegate>
@property(atomic, copy, readonly, nullable) NSString *target;
@end

std::shared_ptr<nativium::WorkerPlatform> SNMakeWorkerPlatform(NSString *_Nonnull baseURL, NSString *_Nonnull files,
                                                               id<SNEngineDelegate> _Nullable delegate);
