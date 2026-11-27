/*
 * design-canvas: one frame's address, read inside an Android app exactly as the tools read it (parseCanvasAddress in
 * tool/drivers/contract.mjs, the reference this parser is checked against field by field). Plain Kotlin with no Android
 * import, so it can be checked on a plain JVM.
 *
 *   /trips?canvas=empty                                  a route of the app with its pinned state
 *   /trips?explore=<canvas>/<question>/<option>&state=s  an option drawn inside the real screen (a slot)
 *   /design-canvas/explore/<canvas>/<question>/<option>?state=s     an option on a page of its own
 *   /design-canvas/system/<set>,<set>?cell=<key>         the Design System specimen
 *
 * DELETE WITH: the design-canvas/ folder.
 */
package designcanvas

import java.net.URI
import java.net.URLDecoder

/** An exploration option: which one, and which of its states. */
data class CanvasExplore(val slug: String, val question: String, val option: String, val state: String?) {
    /** The option's id in the registry: `<canvas>/<question>/<option>`. */
    val key: String get() = "$slug/$question/$option"
}

/** The Design System sets a specimen draws, and the one cell it was asked for, if any. */
data class CanvasSystem(val sets: List<String>, val cell: String?)

/**
 * One address, read. `kind` is "screen", "option" or "system"; `route` is the app's own address with the canvas's parameters
 * taken out; `state` is the pinned state (`?canvas=`).
 */
data class CanvasAddress(
    val kind: String,
    val route: String,
    val path: String,
    val query: Map<String, String>,
    val hash: String,
    val state: String?,
    val explore: CanvasExplore?,
    val system: CanvasSystem?,
) {
    companion object {
        private const val STATE_PARAM = "canvas"
        private const val EXPLORE_PARAM = "explore"
        private const val OPEN_PARAM = "design-canvas-open"
        private val OPTION_PAGE = Regex("^(.*?)/design-canvas/explore/([^/?#]+)/([^/?#]+)/([^/?#]+?)/?$")
        private val SYSTEM_PAGE = Regex("^(.*?)/design-canvas/system(?:/([^/?#]*))?/?$")
        private val WEB = Regex("^https?://", RegexOption.IGNORE_CASE)

        private fun decode(text: String): String =
            try {
                URLDecoder.decode(text, "UTF-8")
            } catch (error: IllegalArgumentException) {
                text
            }

        private class QueryPair(val raw: String, val key: String, val value: String)

        /** The address read, or an IllegalArgumentException saying why the canvas never writes such an address. */
        fun parse(address: String?): CanvasAddress {
            var text = address?.trim() ?: ""
            if (WEB.containsMatchIn(text)) {
                val uri = URI(text)
                text = (uri.rawPath ?: "") + (uri.rawQuery?.let { "?$it" } ?: "") + (uri.rawFragment?.let { "#$it" } ?: "")
            }
            if (!text.startsWith("/")) {
                throw IllegalArgumentException("address \"${address ?: ""}\": an address is a route starting with /, as the declaration writes it")
            }
            val hashAt = text.indexOf('#')
            val hash = if (hashAt == -1) "" else text.substring(hashAt)
            val beforeHash = if (hashAt == -1) text else text.substring(0, hashAt)
            val queryAt = beforeHash.indexOf('?')
            val pathPart = if (queryAt == -1) beforeHash else beforeHash.substring(0, queryAt)
            val pairs = (if (queryAt == -1) "" else beforeHash.substring(queryAt + 1))
                .split("&")
                .filter { it.isNotEmpty() }
                .map { raw ->
                    val at = raw.indexOf('=')
                    QueryPair(raw, decode(if (at == -1) raw else raw.substring(0, at)), decode(if (at == -1) "" else raw.substring(at + 1)))
                }
            fun valueOf(key: String): String? = pairs.firstOrNull { it.key == key }?.value

            val optionPage = OPTION_PAGE.find(pathPart)
            val systemPage = if (optionPage != null) null else SYSTEM_PAGE.find(pathPart)
            val slotted = valueOf(EXPLORE_PARAM)
            val ownState = optionPage == null && slotted == null
            val canvasKeys = mutableSetOf(STATE_PARAM, EXPLORE_PARAM, OPEN_PARAM)
            if (!ownState) canvasKeys.add("state")
            if (systemPage != null) canvasKeys.add("cell")
            val kept = pairs.filter { it.key !in canvasKeys }

            var kind = "screen"
            var path = pathPart
            var explore: CanvasExplore? = null
            var system: CanvasSystem? = null
            if (optionPage != null) {
                kind = "option"
                path = optionPage.groupValues[1].ifEmpty { "/" }
                explore = CanvasExplore(decode(optionPage.groupValues[2]), decode(optionPage.groupValues[3]), decode(optionPage.groupValues[4]), valueOf("state"))
            } else if (systemPage != null) {
                val sets = decode(systemPage.groupValues[2]).split(",").map { it.trim() }.filter { it.isNotEmpty() }
                if (sets.isEmpty()) throw IllegalArgumentException("address $address: /design-canvas/system/ names no set")
                kind = "system"
                path = systemPage.groupValues[1].ifEmpty { "/" }
                system = CanvasSystem(sets, valueOf("cell"))
            } else if (slotted != null) {
                val parts = slotted.split("/")
                if (parts.size != 3 || parts.any { it.isEmpty() }) {
                    throw IllegalArgumentException("address $address: explore=$slotted is not <canvas>/<question>/<option>")
                }
                explore = CanvasExplore(parts[0], parts[1], parts[2], valueOf("state"))
            }
            val search = kept.joinToString("&") { it.raw }
            val query = LinkedHashMap<String, String>()
            for (pair in kept) query[pair.key] = pair.value
            return CanvasAddress(
                kind = kind,
                route = path + (if (search.isNotEmpty()) "?$search" else "") + hash,
                path = path,
                query = query,
                hash = hash,
                state = valueOf(STATE_PARAM),
                explore = explore,
                system = system,
            )
        }
    }
}
