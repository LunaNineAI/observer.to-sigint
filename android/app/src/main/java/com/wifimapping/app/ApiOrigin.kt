package com.wifimapping.app

import java.net.URL

/**
 * An upload carries the signed-in token and the whole survey, so the address is
 * limited to the Observer.to service and a loopback development server.
 */
object ApiOrigin {
    private const val CLOUD = "https://observer.to"

    fun trusted(raw: String?): String? {
        val value = raw?.trim().orEmpty()
        if (value.isEmpty()) return null
        val url = try {
            URL(value)
        } catch (error: Exception) {
            return null
        }
        if (!url.protocol.equals("https", ignoreCase = true)) return null
        if (url.userInfo != null || url.query != null || url.ref != null) return null
        if (url.path.isNotEmpty() && url.path != "/") return null
        val host = url.host.lowercase()
        val port = if (url.port == -1) "" else ":${url.port}"
        val origin = "https://$host$port"
        if (origin == CLOUD) return CLOUD
        if (host.endsWith(".observer.to")) return origin
        if (host == "127.0.0.1" || host == "localhost") return origin
        return null
    }
}
