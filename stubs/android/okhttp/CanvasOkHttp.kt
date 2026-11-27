/*
 * design-canvas: a frame's network rules for an app whose requests go through OkHttp (Retrofit, Apollo, Coil and most Android
 * clients do). Copied into the debug build only when the app uses OkHttp, and added to the app's client by one local line:
 *
 *   OkHttpClient.Builder().addInterceptor(designcanvas.CanvasOkHttp.interceptor) // design-canvas:local
 *
 * The rules are the declaration's own `network` list (tool/network.mjs), arriving with the frame's address:
 *
 *   { hold: "<operation or address part>" }   never answered: the screen stays in its loading state
 *   { fail: "...", message: "Offline" }        a GraphQL error, or a 500 with { "error": message } for any other address
 *   { answer: "...", data: ... }               answered 200 with data (GraphQL: { data, errors })
 *   { writes: "allow" }                        saves reach the server; without it every write is stopped before it leaves
 *
 * A rule naming a value with a `/` matches any request whose address contains it; any other value is a GraphQL operation's name.
 * Writes are stopped by default, as on the web: a GraphQL mutation, and any request that is not GET, HEAD or OPTIONS. Outside a
 * canvas frame nothing is changed.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
package designcanvas

import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

object CanvasOkHttp {
    private val READS = setOf("GET", "HEAD", "OPTIONS")
    private val OPERATION = Regex("""\b(query|mutation|subscription)\s+([A-Za-z_]\w*)""")
    private val JSON = "application/json".toMediaType()

    init {
        CanvasState.networkHooked = true
    }

    val interceptor: Interceptor = Interceptor { chain -> handle(chain) }

    private class Sent(val graphql: Boolean, val name: String?, val type: String?)

    private fun read(request: Request): Sent {
        val graphql = request.url.encodedPath.contains("graphql")
        if (!graphql) return Sent(false, null, null)
        val body = request.body?.let { one ->
            val buffer = Buffer()
            one.writeTo(buffer)
            buffer.readUtf8()
        } ?: request.url.queryParameter("query")?.let { JSONObject().put("query", it).toString() } ?: ""
        val json = try {
            JSONObject(body)
        } catch (error: org.json.JSONException) {
            null
        }
        val document = json?.optString("query").orEmpty()
        val found = OPERATION.find(document)
        val name = json?.optString("operationName")?.takeIf { it.isNotEmpty() && it != "null" } ?: found?.groupValues?.get(2)
        return Sent(true, name, found?.groupValues?.get(1) ?: if (document.trimStart().startsWith("{")) "query" else null)
    }

    private fun matches(value: String, request: Request, sent: Sent): Boolean =
        if (value.contains('/')) request.url.toString().contains(value) else sent.graphql && sent.name == value

    private fun respond(request: Request, code: Int, body: Any?): Response =
        Response.Builder()
            .request(request)
            .protocol(Protocol.HTTP_1_1)
            .code(code)
            .message(if (code == 200) "OK" else "Canvas")
            .body((body ?: JSONObject.NULL).toString().toResponseBody(JSON))
            .build()

    private fun handle(chain: Interceptor.Chain): Response {
        val rules = CanvasState.network
        val request = chain.request()
        if (CanvasState.address == null) return chain.proceed(request)
        val sent = read(request)
        val list = rules ?: JSONArray()
        var allowWrites = false
        for (at in 0 until list.length()) {
            val rule = list.optJSONObject(at) ?: continue
            if (rule.optString("writes") == "allow") allowWrites = true
            rule.optString("hold").takeIf { it.isNotEmpty() && matches(it, request, sent) }?.let {
                while (!chain.call().isCanceled()) Thread.sleep(200)
                throw IOException("held by the design canvas")
            }
            rule.optString("fail").takeIf { it.isNotEmpty() && matches(it, request, sent) }?.let {
                val message = rule.optString("message").ifEmpty { "Failed" }
                return if (sent.graphql) respond(request, 200, JSONObject().put("data", JSONObject.NULL).put("errors", JSONArray().put(JSONObject().put("message", message))))
                else respond(request, 500, JSONObject().put("error", message))
            }
            rule.optString("answer").takeIf { it.isNotEmpty() && matches(it, request, sent) }?.let {
                val data = rule.opt("data")
                return if (sent.graphql) respond(request, 200, JSONObject().put("data", data ?: JSONObject.NULL).apply { rule.optJSONArray("errors")?.let { put("errors", it) } })
                else respond(request, 200, data)
            }
        }
        val write = if (sent.graphql) sent.type != "query" else request.method.uppercase() !in READS
        if (write && !allowWrites) throw IOException("the design canvas stopped a write (${request.method} ${request.url.encodedPath}): canvas frames never save")
        return chain.proceed(request)
    }
}
