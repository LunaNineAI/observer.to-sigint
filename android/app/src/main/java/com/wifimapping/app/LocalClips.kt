package com.wifimapping.app

import android.content.Context
import java.io.File

object LocalClips {
    private val uuid = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$")

    @Volatile
    var pending: File? = null

    fun remember(context: Context, workspaceId: String, clipId: String): Boolean {
        val pendingFile = pending ?: return false
        val dest = clipFile(context, workspaceId, clipId) ?: return false
        dest.parentFile?.mkdirs()
        val moved = pendingFile.renameTo(dest) || pendingFile.copyTo(dest, overwrite = true).let {
            pendingFile.delete()
            dest.isFile
        }
        if (!moved) return false
        pending = null
        return true
    }

    fun forget(context: Context, workspaceId: String, clipId: String): Boolean {
        val file = clipFile(context, workspaceId, clipId) ?: return false
        if (file.exists()) file.delete()
        return true
    }

    fun discard() {
        val file = pending ?: return
        pending = null
        if (file.exists()) file.delete()
    }

    fun list(context: Context, workspaceId: String): List<String> {
        if (!uuid.matches(workspaceId)) return emptyList()
        val dir = File(root(context), workspaceId)
        if (!dir.isDirectory) return emptyList()
        val rootPath = root(context).canonicalPath + File.separator
        if (!dir.canonicalPath.startsWith(rootPath)) return emptyList()
        return dir.listFiles()?.mapNotNull { file ->
            val name = file.name
            if (!name.endsWith(".mp4")) return@mapNotNull null
            val id = name.removeSuffix(".mp4")
            if (uuid.matches(id)) id else null
        } ?: emptyList()
    }

    private fun root(context: Context): File = File(context.filesDir, "silent-video")

    private fun clipFile(context: Context, workspaceId: String, clipId: String): File? {
        if (!uuid.matches(workspaceId) || !uuid.matches(clipId)) return null
        val root = root(context)
        val file = File(File(root, workspaceId), "$clipId.mp4")
        val rootPath = root.canonicalPath + File.separator
        if (!file.canonicalPath.startsWith(rootPath)) return null
        return file
    }
}
