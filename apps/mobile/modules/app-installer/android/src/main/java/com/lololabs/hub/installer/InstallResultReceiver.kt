package com.lololabs.hub.installer

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build

class InstallResultReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val operationId = intent.getStringExtra(EXTRA_OPERATION_ID) ?: return
    val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
    val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)

    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
      val confirmation = if (Build.VERSION.SDK_INT >= 33) {
        intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
      } else {
        @Suppress("DEPRECATION")
        intent.getParcelableExtra(Intent.EXTRA_INTENT)
      }
      try {
        checkNotNull(confirmation)
        // A backgrounded installer task can reopen its old dialog even after
        // abandonSession. A retry must always prompt for its own session.
        context.startActivity(
          confirmation.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_HISTORY)
        )
      } catch (_: RuntimeException) {
        // A missing/blocked confirmation must never crash the receiver or commit again.
        // If Android still owns the session, keep it visible for explicit cancellation.
        runCatching { InstallOperationStore.abandon(context, operationId) }
      }
      return
    }

    val normalized = when (status) {
      PackageInstaller.STATUS_SUCCESS -> "success"
      PackageInstaller.STATUS_FAILURE_ABORTED -> "cancelled"
      PackageInstaller.STATUS_FAILURE_BLOCKED -> "blocked"
      PackageInstaller.STATUS_FAILURE_INVALID -> "invalid"
      PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "incompatible"
      PackageInstaller.STATUS_FAILURE_CONFLICT -> "conflict"
      PackageInstaller.STATUS_FAILURE_STORAGE -> "storage"
      else -> "failure"
    }
    InstallOperationStore.finish(context, operationId, normalized, message)
  }

  companion object {
    const val EXTRA_OPERATION_ID = "hub.operation_id"
  }
}
