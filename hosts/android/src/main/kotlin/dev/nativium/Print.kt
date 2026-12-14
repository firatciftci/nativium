package dev.nativium

import android.content.Context
import android.graphics.Color
import android.graphics.pdf.PdfDocument
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.text.TextPaint
import android.view.View
import android.view.ViewGroup
import java.io.ByteArrayOutputStream
import java.io.FileOutputStream
import java.util.Locale

private const val POINTS = 72f / 96f
private val LETTER_REGIONS = setOf("US", "CA", "MX", "PH", "CL", "CO", "VE", "PR")

internal fun printPaper(): FloatArray =
  if (Locale.getDefault().country in LETTER_REGIONS) floatArrayOf(816f, 1056f)
  else floatArrayOf(210f / 25.4f * 96f, 297f / 25.4f * 96f)

internal class PrintMargin(val page: Int, val text: String, val x: Float, val baseline: Float, val paint: TextPaint)

internal fun printPdf(
  content: View,
  density: Float,
  geometry: FloatArray,
  repeats: List<View>,
  origin: Pair<Float, Float>,
  margins: List<PrintMargin>,
): ByteArray {
  val (originX, originY) = origin
  val document = PdfDocument()
  val pages = geometry.toList().chunked(7).filter { it.size == 7 }
  val firstTop = pages.firstOrNull()?.get(0) ?: 0f
  for ((index, page) in pages.withIndex()) {
    val (top, width, height) = page
    val info = PdfDocument.PageInfo.Builder((width * POINTS).toInt(), (height * POINTS).toInt(), index + 1).create()
    val sheet = document.startPage(info)
    val canvas = sheet.canvas
    canvas.scale(POINTS / density, POINTS / density)
    canvas.clipRect(0f, 0f, width * density, height * density)
    canvas.save()
    canvas.translate(originX * density, (originY - top) * density)
    content.draw(canvas)
    canvas.restore()
    for (margin in margins) {
      if (margin.page == index && Color.alpha(margin.paint.color) > 0) {
        canvas.drawText(margin.text, margin.x * density, margin.baseline * density, margin.paint)
      }
    }
    if (top > firstTop) {
      for (view in repeats) {
        val (x, y) = offsetIn(view, content)
        canvas.save()
        canvas.translate(x + originX * density, y + (originY - firstTop) * density)
        view.draw(canvas)
        canvas.restore()
      }
    }
    document.finishPage(sheet)
  }
  val bytes = ByteArrayOutputStream().also(document::writeTo).toByteArray()
  document.close()
  return bytes
}

private fun offsetIn(view: View, ancestor: View): Pair<Float, Float> {
  var x = 0f
  var y = 0f
  var at: View? = view
  while (at != null && at !== ancestor) {
    x += at.left + at.translationX - at.scrollX
    y += at.top + at.translationY - at.scrollY
    at = at.parent as? ViewGroup
  }
  return x + view.scrollX to y + view.scrollY
}

internal fun showPrintDialog(context: Context, name: String, pdf: ByteArray) {
  val manager = context.getSystemService(PrintManager::class.java) ?: return
  manager.print(
    name,
    object : PrintDocumentAdapter() {
      override fun onLayout(
        oldAttributes: PrintAttributes?,
        newAttributes: PrintAttributes,
        cancellationSignal: CancellationSignal,
        callback: LayoutResultCallback,
        extras: Bundle?,
      ) {
        if (cancellationSignal.isCanceled) {
          callback.onLayoutCancelled()
          return
        }
        val info = PrintDocumentInfo.Builder(name).setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).build()
        callback.onLayoutFinished(info, oldAttributes != newAttributes)
      }

      override fun onWrite(
        pages: Array<out PageRange>,
        destination: ParcelFileDescriptor,
        cancellationSignal: CancellationSignal,
        callback: WriteResultCallback,
      ) {
        FileOutputStream(destination.fileDescriptor).use { it.write(pdf) }
        callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
      }
    },
    null,
  )
}
