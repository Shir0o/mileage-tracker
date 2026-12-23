package com.shir0o.mileagetracker.capture

import kotlin.math.cos
import kotlin.math.hypot

/**
 * Turns a drive's recorded GPS fixes into the route line the web app draws:
 * Douglas-Peucker simplification, then Google's encoded polyline format
 * (precision 5). Only the drawn line is simplified; miles never come from it.
 */
object RouteEncoder {

    data class RoutePoint(val latitude: Double, val longitude: Double)

    /** Farthest a dropped fix may lie from the simplified line. */
    private const val TOLERANCE_METERS = 5.0
    private const val METERS_PER_DEGREE = 111_195.0
    private const val PRECISION = 1e5

    /** The encoded route, or null when there are too few fixes to draw a line. */
    fun encodeRoute(points: List<RoutePoint>): String? =
        if (points.size < 2) null else encode(simplify(points))

    /** Drops fixes within [toleranceMeters] of the line; always keeps both ends. */
    fun simplify(
        points: List<RoutePoint>,
        toleranceMeters: Double = TOLERANCE_METERS,
    ): List<RoutePoint> {
        if (points.size <= 2) return points
        val keep = BooleanArray(points.size)
        keep[0] = true
        keep[points.lastIndex] = true
        // An explicit stack: a long drive could overflow a recursive version.
        val pending = ArrayDeque<Pair<Int, Int>>()
        pending.addLast(0 to points.lastIndex)
        while (pending.isNotEmpty()) {
            val (first, last) = pending.removeLast()
            var farthest = -1
            var farthestMeters = toleranceMeters
            for (index in first + 1 until last) {
                val meters = metersFromSegment(points[index], points[first], points[last])
                if (meters > farthestMeters) {
                    farthest = index
                    farthestMeters = meters
                }
            }
            if (farthest != -1) {
                keep[farthest] = true
                pending.addLast(first to farthest)
                pending.addLast(farthest to last)
            }
        }
        return points.filterIndexed { index, _ -> keep[index] }
    }

    fun encode(points: List<RoutePoint>): String {
        val encoded = StringBuilder()
        var previousLat = 0L
        var previousLng = 0L
        for (point in points) {
            val lat = Math.round(point.latitude * PRECISION)
            val lng = Math.round(point.longitude * PRECISION)
            appendValue(encoded, lat - previousLat)
            appendValue(encoded, lng - previousLng)
            previousLat = lat
            previousLng = lng
        }
        return encoded.toString()
    }

    private fun appendValue(encoded: StringBuilder, delta: Long) {
        var value = if (delta < 0) (delta shl 1).inv() else delta shl 1
        while (value >= 0x20) {
            encoded.append(((value and 0x1f) or 0x20).plus(63).toInt().toChar())
            value = value shr 5
        }
        encoded.append((value + 63).toInt().toChar())
    }

    /** Distance to the segment on a flat plane, accurate at the scale of a road. */
    private fun metersFromSegment(point: RoutePoint, start: RoutePoint, end: RoutePoint): Double {
        val metersPerLng = METERS_PER_DEGREE * cos(Math.toRadians(start.latitude))
        val endX = (end.longitude - start.longitude) * metersPerLng
        val endY = (end.latitude - start.latitude) * METERS_PER_DEGREE
        val x = (point.longitude - start.longitude) * metersPerLng
        val y = (point.latitude - start.latitude) * METERS_PER_DEGREE
        val lengthSquared = endX * endX + endY * endY
        val along = if (lengthSquared == 0.0) {
            0.0
        } else {
            ((x * endX + y * endY) / lengthSquared).coerceIn(0.0, 1.0)
        }
        return hypot(x - along * endX, y - along * endY)
    }
}
