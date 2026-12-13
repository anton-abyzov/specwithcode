package com.specwithcode.android

import androidx.compose.ui.test.junit4.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.specwithcode.android.ui.files.HostFileWebView
import com.specwithcode.android.ui.files.HostPage
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Collections
import java.util.concurrent.atomic.AtomicBoolean

/**
 * A page from the conversation's machine contacts nothing but its own host: not by a direct
 * picture, a background fetch, a picture that redirects elsewhere, a WebSocket or a form post.
 * Two local servers stand in for the machine and for everyone else.
 */
@RunWith(AndroidJUnit4::class)
class HostPagePolicyTest {
    @get:Rule val compose = createComposeRule()

    private val machine = MockWebServer()
    private val elsewhere = MockWebServer()
    private val machinePaths: MutableList<String> = Collections.synchronizedList(mutableListOf())
    private val elsewherePaths: MutableList<String> = Collections.synchronizedList(mutableListOf())

    @Before fun start() {
        elsewhere.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                elsewherePaths += request.path.orEmpty()
                return MockResponse().setResponseCode(200).setBody("x")
            }
        }
        elsewhere.start()
        machine.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                machinePaths += request.path.orEmpty()
                return when (request.path) {
                    "/redirect.png" -> MockResponse().setResponseCode(302).setHeader("Location", elsewhere.url("/redirected.png"))
                    else -> MockResponse().setResponseCode(200).setHeader("Content-Type", "image/gif").setBody("GIF89a")
                }
            }
        }
        machine.start()
    }

    @After fun stop() {
        machine.shutdown()
        elsewhere.shutdown()
    }

    @Test fun aPageReachesOnlyItsOwnHost() {
        val other = elsewhere.url("/").toString().trimEnd('/')
        val socket = other.replaceFirst("http", "ws")
        val html = """
            <!doctype html><html><head><title>Policy</title></head><body>
            <img src="/own.png">
            <img src="/redirect.png">
            <img src="$other/direct.png">
            <form id="f" method="post" action="$other/post"><input name="a" value="b"></form>
            <script>
              try { fetch("$other/fetch").catch(function () {}); } catch (e) {}
              try { new WebSocket("$socket/socket"); } catch (e) {}
              try { var x = new XMLHttpRequest(); x.open("GET", "$other/xhr"); x.send(); } catch (e) {}
              setTimeout(function () { try { document.getElementById("f").submit(); } catch (e) {} }, 1500);
            </script>
            </body></html>
        """.trimIndent()
        val loaded = AtomicBoolean(false)
        val page = HostPage.Remote(machine.url("/media/page.html?sig=1").toString(), html)
        compose.setContent { HostFileWebView(page, onFailure = {}, onLoaded = { loaded.set(true) }) }
        compose.waitUntil(15_000) { loaded.get() && machinePaths.contains("/redirect.png") && machinePaths.contains("/own.png") }
        // Give anything slower (a socket, a retried fetch) time to try.
        Thread.sleep(3_000)
        compose.waitForIdle()
        assertTrue("the page itself is served by the app, not fetched again: $machinePaths", "/media/page.html?sig=1" !in machinePaths)
        assertEquals("nothing reaches another host", emptyList<String>(), elsewherePaths.toList())
    }
}
