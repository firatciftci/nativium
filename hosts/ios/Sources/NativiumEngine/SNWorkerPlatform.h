#pragma once

#import "SNEngine.h"

#include <NativiumCore/nativium_workers.hpp>

#include <memory>

std::shared_ptr<nativium::WorkerPlatform> SNMakeWorkerPlatform(NSString *_Nonnull baseURL, NSString *_Nonnull files,
                                                               id<SNEngineDelegate> _Nullable delegate);
