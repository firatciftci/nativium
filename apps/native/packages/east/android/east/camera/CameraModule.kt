package east.camera

class CameraModule : CameraSpec() {
  override fun describe(options: Options): String = "east android ${options.east}"
}
