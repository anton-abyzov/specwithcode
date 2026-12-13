package com.specwithcode.sync

/** The sample's open devices: one emulator the release thread opened on the Office Mac. */
internal object FixtureDevices {
    val devices: Map<String, MachineDevices> = mapOf(
        FixtureSample.STUDIO to MachineDevices(
            DeviceSupport.Available,
            listOf(
                DeviceSessionSummary(
                    environmentId = FixtureSample.STUDIO,
                    hostId = "local",
                    deviceId = "emulator-5554",
                    isAndroid = true,
                    name = "Pixel 9",
                    detail = "Android 16 · Office Mac",
                    threadIds = listOf("t-release"),
                ),
            ),
        ),
        FixtureSample.BUILD_BOX to MachineDevices(DeviceSupport.Available),
    )

    const val NO_STREAM = "Sample data has no real device to stream."
}
