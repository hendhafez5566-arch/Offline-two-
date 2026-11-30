"""Browser UI against the isolated server created by manager-activity-api-check."""
import asyncio
import json
import os
from playwright.async_api import async_playwright


async def check():
    url = os.environ["ERP_TEST_URL"]
    tenant = json.dumps(os.environ["ERP_TEST_TENANT"])
    name, value = os.environ["ERP_TEST_COOKIE"].split("=", 1)
    async with async_playwright() as p:
        browser = await p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        for width in (1440, 390):
            context = await browser.new_context(viewport={"width": width, "height": 844})
            await context.add_cookies([{"name": name, "value": value, "url": url}])
            page = await context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            await page.add_init_script(
                f"localStorage.setItem('erp_suite_v32_2_commercial_offline_tenant_connected',{tenant})"
            )
            await page.goto(url + "/api/connected")
            await page.wait_for_function("typeof Auth!=='undefined' && Auth.user?.id==='owner'", timeout=12000)
            await page.evaluate("UI.openPage('activity')")
            assert await page.evaluate("UI.workspaceForPage('activity').id==='admin'")
            card = page.locator("[data-manager-activity]")
            assert await card.get_attribute("dir") == "rtl"
            await card.get_by_text("RC-125").wait_for(timeout=10000)
            await card.locator("[data-activity-search]").fill("QA Sales")
            await card.get_by_text("RC-125").wait_for()
            await card.locator("[data-activity-tab=settings]").click()
            await card.locator("[data-alert-level]").select_option("all")
            await card.locator("[data-alert-save]").click()
            await card.get_by_text("تم حفظ الإعدادات").wait_for()
            assert await card.locator("[data-alert-level]").input_value() == "all"
            assert errors == []
            await context.close()
        await browser.close()
    print("PASS Activity UI: desktop and mobile viewport, RTL, settings navigation, search, save preferences")


asyncio.run(check())
