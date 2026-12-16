package dev.nativium

import android.app.Activity
import android.app.ActivityOptions
import android.app.PictureInPictureParams
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.view.TextureView
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.activity.ComponentActivity

internal class PictureInPictureSession(
  val attach: (TextureView) -> Unit,
  val detach: () -> Unit,
  val changed: (Boolean, Double, Double) -> Unit,
  val dismissed: () -> Unit,
  val aspect: () -> Rational,
)

public class PictureInPictureActivity : ComponentActivity() {
  private lateinit var surface: TextureView
  private var isClosing = false

  internal companion object {
    private const val LAUNCHED = "dev.nativium.pip.launched"
    private var session: PictureInPictureSession? = null
    private var current: PictureInPictureActivity? = null

    fun open(origin: Activity, next: PictureInPictureSession, bounds: Rect) {
      val previous = session
      session = next
      val running = current
      if (running != null) {
        if (previous !== next) {
          previous?.detach()
          previous?.changed?.invoke(false, 0.0, 0.0)
        }
        running.bind()
        running.report()
        return
      }
      val intent = Intent(origin, PictureInPictureActivity::class.java)
      var options: Bundle? = null
      if (Build.VERSION.SDK_INT >= 33 && bounds.width() > 0 && bounds.height() > 0) {
        val params = PictureInPictureParams.Builder().setAspectRatio(next.aspect()).setSourceRectHint(bounds).build()
        options = ActivityOptions.makeLaunchIntoPip(params).toBundle()
        intent.putExtra(LAUNCHED, true)
      }
      origin.startActivity(intent, options)
    }

    fun close(owner: PictureInPictureSession) {
      if (session !== owner) {
        owner.changed(false, 0.0, 0.0)
        return
      }
      val running = current
      if (running == null) {
        session = null
        owner.changed(false, 0.0, 0.0)
        return
      }
      running.isClosing = true
      running.finish()
    }

    fun report(owner: PictureInPictureSession): Boolean {
      val running = current ?: return false
      if (session !== owner || !running.isInPictureInPictureMode) return false
      running.report()
      return true
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (session == null) {
      finish()
      return
    }
    current?.finish()
    current = this
    val frame = FrameLayout(this)
    frame.setBackgroundColor(Color.BLACK)
    surface = TextureView(this)
    frame.addView(surface, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    frame.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> if (isInPictureInPictureMode) report() }
    setContentView(frame)
    bind()
    if (!intent.hasExtra(LAUNCHED)) {
      val entered =
        try {
          enterPictureInPictureMode(params())
        } catch (_: IllegalStateException) {
          false
        }
      if (!entered) finish()
    }
  }

  private fun params(): PictureInPictureParams {
    val builder = PictureInPictureParams.Builder()
    session?.let { builder.setAspectRatio(it.aspect()) }
    return builder.build()
  }

  private fun bind() {
    session?.attach(surface)
    setPictureInPictureParams(params())
  }

  private fun report() {
    val density = resources.displayMetrics.density
    val view = window.decorView
    if (view.width <= 0 || view.height <= 0) return
    session?.changed(true, (view.width / density).toDouble(), (view.height / density).toDouble())
  }

  override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
    if (isInPictureInPictureMode) report() else finish()
  }

  override fun onStop() {
    super.onStop()
    if (isFinishing || isChangingConfigurations) return
    if (!isClosing) session?.dismissed()
    finish()
  }

  override fun onDestroy() {
    super.onDestroy()
    if (current !== this) return
    current = null
    val owner = session ?: return
    session = null
    owner.detach()
    owner.changed(false, 0.0, 0.0)
  }
}
