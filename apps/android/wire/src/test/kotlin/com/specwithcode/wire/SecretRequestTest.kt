package com.specwithcode.wire

import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SecretRequestWireTest {
    private fun item(fields: String): TurnItem = decodeJSON(
        """
        {"id":"ti_s","threadId":"thr_1","ordinal":3,"status":"waiting","updatedAt":"2026-11-28T06:00:05.123Z",
         "type":"secret_request"$fields}
        """.trimIndent(),
    )

    @Test fun secretRequestDecodes() {
        val item = item(""","label":"OpenAI API key","reason":"To call the API","placeholder":"sk-...","secretStatus":"pending"""")
        assertFalse(item.isUnknown)
        assertEquals("secret_request", item.type)
        val request = assertIs<TurnItem.Content.SecretRequestContent>(item.content).value
        assertEquals("OpenAI API key", request.label)
        assertEquals("To call the API", request.reason)
        assertEquals("sk-...", request.placeholder)
        assertTrue(request.isPending)
        assertTrue("secret_request" in TurnItem.knownTypes)
    }

    @Test fun aMissingOrBrokenStatusReadsAsEnded() {
        val missing = assertIs<TurnItem.Content.SecretRequestContent>(item(""","label":"Token"""").content).value
        assertEquals(SecretRequestStatus.Cancelled, missing.secretStatus)
        assertEquals("", missing.reason)
        assertNull(missing.placeholder)
        val broken = assertIs<TurnItem.Content.SecretRequestContent>(item(""","label":7,"secretStatus":{"x":1}""").content).value
        assertEquals("", broken.label)
        assertEquals(SecretRequestStatus.Cancelled, broken.secretStatus)
        val future = assertIs<TurnItem.Content.SecretRequestContent>(item(""","label":"Key","secretStatus":"expired"""").content).value
        assertFalse(future.secretStatus.isKnown)
    }

    @Test fun secretRequestEncodesBack() {
        val item = item(""","label":"Key","reason":"r","secretStatus":"saved"""")
        val again = decodeJSON<TurnItem>(WireJson.encodeToString(TurnItem.serializer(), item))
        assertEquals(item, again)
        assertEquals(SecretRequestStatus.Saved, assertIs<TurnItem.Content.SecretRequestContent>(again.content).value.secretStatus)
    }
}
