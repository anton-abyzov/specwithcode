package com.specwithcode.wire

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class ProviderOptionDescriptorTest {
    private val model = """
        {"slug":"claude-opus-5-5","name":"Opus 5.5","aliases":["opus"],
         "capabilities":{"optionDescriptors":[
           {"id":"effort","label":"Reasoning","type":"select","currentValue":"high",
            "options":[{"id":"low","label":"Low"},{"id":"high","label":"High","isDefault":true},{"label":"no id"}]},
           {"id":"ultracode","label":"Ultracode","description":"Multi-agent workflows","type":"boolean"},
           {"id":"thinking","label":"Thinking","type":"boolean","currentValue":true},
           {"id":"future","label":"Future","type":"slider","min":0},
           {"label":"missing id","type":"boolean"}
         ]}}
    """.trimIndent()

    @Test
    fun decodesSelectAndBooleanOptionsAndDropsUnknownOnes() {
        val decoded = WireJson.decodeFromString(ServerProviderModel.serializer(), model)
        assertEquals(listOf("effort", "ultracode", "thinking"), decoded.optionDescriptors.map { it.id })
        val effort = decoded.optionDescriptors[0]
        val select = effort.kind as ProviderOptionDescriptor.Kind.Select
        assertEquals(listOf("low", "high"), select.choices.map { it.id })
        assertEquals(true, select.choices[1].isDefault)
        assertEquals(ModelOption.Value.Text("high"), effort.currentValue)
        assertEquals(ProviderOptionDescriptor.Kind.Toggle, decoded.optionDescriptors[1].kind)
        assertEquals("Multi-agent workflows", decoded.optionDescriptors[1].description)
        assertEquals(ModelOption.Value.Flag(true), decoded.optionDescriptors[2].currentValue)
    }

    @Test
    fun aModelWithoutCapabilitiesHasNoOptions() {
        val decoded = WireJson.decodeFromString(ServerProviderModel.serializer(), """{"slug":"gpt-5","name":"GPT-5","capabilities":"bad"}""")
        assertTrue(decoded.optionDescriptors.isEmpty())
        assertEquals("GPT-5", decoded.name)
    }

    @Test
    fun encodesAndDecodesBackUnchanged() {
        val decoded = WireJson.decodeFromString(ServerProviderModel.serializer(), model)
        val again = WireJson.decodeFromString(ServerProviderModel.serializer(), WireJson.encodeToString(ServerProviderModel.serializer(), decoded))
        assertEquals(decoded, again)
    }

    @Test
    fun providerSummaryKeepsTheModelsOptions() {
        val provider = """{"instanceId":"claudeAgent","driver":"claudeAgent","enabled":true,"installed":true,"status":"ready","models":[$model]}"""
        val decoded = WireJson.decodeFromString(ServerProviderSummary.serializer(), provider)
        assertEquals(3, decoded.models.single().optionDescriptors.size)
    }
}
