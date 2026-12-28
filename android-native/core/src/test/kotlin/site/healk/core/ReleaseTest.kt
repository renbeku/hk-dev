package site.healk.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ReleaseTest {
    @Test fun order() {
        assertTrue(Release.newer("1.1.1", "1.1.0")); assertTrue(Release.newer("1.10.0", "1.9.9")); assertTrue(Release.newer("2.0.0", "1.99.99"))
        assertFalse(Release.newer("1.1.0", "1.1.0")); assertFalse(Release.newer("1.0.9", "1.1.0"))
    }

    @Test fun feed() {
        val sum = "a".repeat(64); assertEquals(Release("1.2.3", 5, sum), Release.parse("""{"version":"1.2.3","size":5,"sha256":"$sum"}"""))
        for (bad in listOf("{}", """{"version":"1.2","size":5,"sha256":"$sum"}""", """{"version":"1.2.3","size":0,"sha256":"$sum"}""", """{"version":"1.2.3","size":5,"sha256":"zz"}""", """{"version":"1.2.3","size":999999999999,"sha256":"$sum"}""", "<html>")) assertFailsWith<Exception> { Release.parse(bad) }
    }
}
