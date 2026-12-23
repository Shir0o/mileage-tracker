package com.shir0o.mileagetracker

import com.shir0o.mileagetracker.capture.RouteEncoder
import com.shir0o.mileagetracker.capture.RouteEncoder.RoutePoint
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class RouteEncoderTest {

    /** The worked example in Google's encoded polyline documentation. */
    private val documented = listOf(
        RoutePoint(38.5, -120.2),
        RoutePoint(40.7, -120.95),
        RoutePoint(43.252, -126.453),
    )

    @Test
    fun `encodes the documented example, which the web app decodes`() {
        assertEquals("_p~iF~ps|U_ulLnnqC_mqNvxq`@", RouteEncoder.encode(documented))
        assertEquals("_p~iF~ps|U_ulLnnqC_mqNvxq`@", RouteEncoder.encodeRoute(documented))
    }

    @Test
    fun `needs at least two fixes to make a route`() {
        assertNull(RouteEncoder.encodeRoute(emptyList()))
        assertNull(RouteEncoder.encodeRoute(documented.take(1)))
    }

    @Test
    fun `drops fixes along a straight road and keeps the turn`() {
        val north = (0..50).map { RoutePoint(40.0 + it * 0.0002, -100.0) }
        val east = (1..50).map { RoutePoint(40.01, -100.0 + it * 0.0002) }

        assertEquals(
            listOf(north.first(), north.last(), east.last()),
            RouteEncoder.simplify(north + east),
        )
    }

    @Test
    fun `keeps the shape of a round trip that ends where it began`() {
        val out = (0..20).map { RoutePoint(40.0 + it * 0.0005, -100.0) }
        val loop = out + out.reversed()

        val simplified = RouteEncoder.simplify(loop)

        assertEquals(loop.first(), simplified.first())
        assertEquals(loop.last(), simplified.last())
        assertTrue(simplified.any { it == out.last() })
    }

    @Test
    fun `handles hours of fixes`() {
        val fixes = (0 until 10_000).map {
            RoutePoint(40.0 + it * 0.0001, -100.0 + Math.sin(it / 50.0) * 0.01)
        }
        val simplified = RouteEncoder.simplify(fixes)
        assertTrue(simplified.size in 3 until fixes.size)
    }
}
