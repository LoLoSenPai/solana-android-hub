package com.lololabs.hub.installer

import android.content.Context
import org.json.JSONObject

internal object InstallOperationStore {
  private const val PREFERENCES = "hub_installer_operations"
  // The session may disappear just before the terminal broadcast reaches us.
  private const val RESULT_GRACE_MS = 3_000L

  private fun preferences(context: Context) = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
  private fun activeKey(packageName: String) = "active:$packageName"
  private fun read(context: Context, operationId: String) =
    preferences(context).getString(operationId, null)?.let { JSONObject(it) }

  // The package lock survives activity recreation and process death. A late broadcast
  // for an older attempt must never release the lock of a newer attempt.
  @Synchronized
  fun submit(context: Context, operationId: String, packageName: String, sessionId: Int) {
    if (pending(context, packageName) != null) {
      throw InstallerException("INSTALL_ALREADY_PENDING", "Android already has an installation for this app")
    }
    val value = JSONObject()
      .put("operationId", operationId)
      .put("packageName", packageName)
      .put("sessionId", sessionId)
      .put("status", "submitted")
      .put("updatedAt", System.currentTimeMillis())
    val saved = preferences(context).edit()
      .putString(operationId, value.toString())
      .putString(activeKey(packageName), operationId)
      .commit()
    if (!saved) throw InstallerException("INSTALL_STATE_ERROR", "Could not save the installation session")
  }

  @Synchronized
  fun finish(context: Context, operationId: String, status: String, statusMessage: String?) {
    val value = read(context, operationId) ?: return
    if (value.getString("status") !in setOf("submitted", "interrupted")) return
    value.put("status", status).put("statusMessage", statusMessage).put("updatedAt", System.currentTimeMillis())
    val prefs = preferences(context)
    val key = activeKey(value.getString("packageName"))
    val editor = prefs.edit().putString(operationId, value.toString())
    if (prefs.getString(key, null) == operationId) editor.remove(key)
    editor.apply()
  }

  @Synchronized
  fun pending(context: Context, packageName: String): Map<String, Any?>? {
    val id = preferences(context).getString(activeKey(packageName), null) ?: return null
    return get(context, id)?.takeIf { it["status"] == "submitted" }
  }

  @Synchronized
  fun get(context: Context, operationId: String): Map<String, Any?>? {
    val value = read(context, operationId) ?: return null
    val updatedAt = value.getLong("updatedAt")
    if (value.getString("status") == "submitted" && value.has("sessionId")) {
      val session = context.packageManager.packageInstaller.getSessionInfo(value.getInt("sessionId"))
      val missingSince = value.optLong("missingSince", 0L)
      val now = System.currentTimeMillis()
      if (session == null) {
        if (missingSince == 0L || missingSince > now) {
          value.put("missingSince", now)
          preferences(context).edit().putString(operationId, value.toString()).apply()
        } else if (now - missingSince >= RESULT_GRACE_MS) {
          finish(context, operationId, "interrupted", null)
          return get(context, operationId)
        }
      } else if (missingSince != 0L) {
        value.remove("missingSince")
        preferences(context).edit().putString(operationId, value.toString()).apply()
      }
    }
    return mapOf(
      "operationId" to operationId,
      "packageName" to value.getString("packageName"),
      "status" to value.getString("status"),
      "statusMessage" to if (value.isNull("statusMessage")) null else value.getString("statusMessage"),
      "updatedAt" to updatedAt.toDouble()
    )
  }

  @Synchronized
  fun abandon(context: Context, operationId: String) {
    val value = read(context, operationId) ?: return
    val packageName = value.getString("packageName")
    if (preferences(context).getString(activeKey(packageName), null) != operationId) return
    val installer = context.packageManager.packageInstaller
    val sessionId = value.getInt("sessionId")
    val session = installer.getSessionInfo(sessionId) ?: return
    if (session.appPackageName != packageName || session.installerPackageName != context.packageName) {
      throw InstallerException("INSTALL_STATE_ERROR", "Cannot confirm the installation session")
    }
    installer.abandonSession(sessionId)
    // Keep the lock until Android confirms cancellation or removes this session.
  }
}
