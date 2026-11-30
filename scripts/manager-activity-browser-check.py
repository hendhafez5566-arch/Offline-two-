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
        context = await browser.new_context(viewport={"width": 390, "height": 844}, service_workers="block")
        page = await context.new_page()
        origin = url
        alert_url = "https://alerts.example.test"
        event_path = "/api/activity/device-events"
        forwarded = []

        async def forward(route):
            headers = {"Access-Control-Allow-Origin": origin,
                       "Access-Control-Allow-Headers": "Authorization, Content-Type",
                       "Access-Control-Allow-Methods": "POST"}
            if route.request.method == "OPTIONS":
                await route.fulfill(status=204, headers=headers)
                return
            payload = route.request.post_data_json
            forwarded.extend(payload["events"])
            upstream = await context.request.post(
                url + event_path, data=payload,
                headers={"Authorization": route.request.headers["authorization"]},
            )
            await route.fulfill(status=upstream.status, headers=headers, json=await upstream.json())

        await page.route(alert_url + event_path, forward)
        await page.goto(url)
        await page.evaluate('''() => {
            DB.data=deep(Seed);DB.data.meta.setupComplete=true;DB.ensure();
            Auth.user={id:'offline-manager',name:'Offline QA',role:'admin',active:true,onboardingSeen:true,permissions:{all:true}};
            DB.data.users=[Auth.user];
            document.getElementById('login').classList.add('hidden');
            document.getElementById('app').classList.remove('hidden');
            UI.init();UI.openPage('activity');
        }''')
        await page.locator("[data-activity-tab=settings]").click()
        await page.locator("[data-device-server]").fill(alert_url)
        await page.locator("[data-device-token]").fill(os.environ["ERP_TEST_DEVICE"])
        await page.locator("[data-activity-configure]").click()
        await page.locator("[data-activity-sync]").wait_for()
        await context.set_offline(True)
        durable = await page.evaluate('''async()=>{
            Transactions.addCustomer({name:'Offline Customer QA'});
            return (await DB.save(false)).durable;
        }''')
        assert durable and not forwarded
        assert await page.evaluate("DB.data.activityQueue.length===1")
        async with page.expect_response(lambda response: response.url==alert_url+event_path and response.request.method=="POST"):
            await context.set_offline(False)
        await page.wait_for_function("Object.keys(localStorage).some(key=>key.includes(':ack:')&&localStorage.getItem(key).length>2)")
        await page.locator("[data-activity-sync]").click()
        await page.get_by_text("الأحداث المعلقة: 0").wait_for(timeout=10000)
        assert len(forwarded) == 1 and forwarded[0]["entity"] == "customer"
        await context.close()
        await browser.close()
    print("PASS Activity UI: desktop and mobile viewport, RTL, settings navigation, search, save preferences, durable Offline queue and reconnect")


asyncio.run(check())
