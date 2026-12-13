package com.specwithcode.sync

import com.specwithcode.wire.SecretRequest
import com.specwithcode.wire.SecretRequestStatus
import com.specwithcode.wire.TurnItem
import com.specwithcode.wire.WireJson
import kotlin.test.Test
import kotlin.test.assertEquals

class SecretNoticeTest {
    @Test fun noticeTextFollowsTheStatus() {
        fun notice(label: String, status: SecretRequestStatus) = TranscriptMapper.secretNotice(SecretRequest(label, secretStatus = status))
        assertEquals("Waiting for OpenAI API key. Enter it on your computer or the desktop app.", notice("OpenAI API key", SecretRequestStatus.Pending))
        assertEquals("Waiting for a secret. Enter it on your computer or the desktop app.", notice("  ", SecretRequestStatus.Pending))
        assertEquals("OpenAI API key: Saved securely and kept private", notice(" OpenAI API key ", SecretRequestStatus.Saved))
        assertEquals("Token: Declined", notice("Token", SecretRequestStatus.Declined))
        assertEquals("Token: Request ended", notice("Token", SecretRequestStatus.Cancelled))
        assertEquals("Secret: Request ended", notice("", SecretRequestStatus("expired")))
    }

    @Test fun aSecretRequestItemBecomesANoticeRow() {
        val item = WireJson.decodeFromString(
            TurnItem.serializer(),
            """{"id":"ti_s","threadId":"thr_1","ordinal":3,"status":"waiting","updatedAt":"2026-11-28T06:00:05.123Z","type":"secret_request","label":"Key","secretStatus":"pending"}""",
        )
        assertEquals(TranscriptRow.Kind.Notice("Waiting for Key. Enter it on your computer or the desktop app."), TranscriptMapper.kind(item, environmentId = "env_1"))
    }
}
