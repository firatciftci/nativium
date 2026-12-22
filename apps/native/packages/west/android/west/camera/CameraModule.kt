package west.camera

class CameraModule : CameraSpec() {
  override fun describe(options: Options): String = "west android ${options.west}"
}
