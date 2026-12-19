package com.desigrit.zebby

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.test.core.app.ApplicationProvider
import com.desigrit.zebby.ui.employerIcon
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class EmployerIconsTest {
    @Test fun bundledMarksAreMappedAndDrawableAtRowSize() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val fields = R.drawable::class.java.fields.filter { it.name.startsWith("employer_") }
        assertTrue(fields.isNotEmpty())
        val image = Bitmap.createBitmap(51, 51, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(image)
        val pixels = IntArray(51 * 51)
        fields.forEach { field ->
            val resId = field.getInt(null)
            assertEquals(field.name, resId, employerIcon(field.name.removePrefix("employer_")))
            val icon = requireNotNull(context.getDrawable(resId))
            image.eraseColor(0)
            icon.setBounds(0, 0, 51, 51)
            icon.draw(canvas)
            image.getPixels(pixels, 0, 51, 0, 0, 51, 51)
            assertTrue(field.name, pixels.any { it ushr 24 > 0 })
        }
        image.recycle()
    }
}
