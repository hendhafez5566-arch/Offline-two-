"""Exercise the report dialog against isolated fictitious ledger data in Chromium."""
import io
import os
import subprocess
import tempfile
from pathlib import Path

from openpyxl import Workbook, load_workbook
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ENTRY = """
import './src/main';
import { DB } from './src/persistence/browser-store';
import { Accounting } from './src/accounting/engine';
import { Invoices } from './src/accounting/invoices';
import { Transactions } from './src/accounting/transactions';
import { Auth } from './src/security/auth';
import { professionalReport } from './src/reports/professional-data';
import { VisaOnly } from './src/core/umrah/visa-only';
import { UmrahCore_DB } from './src/core/umrah/data';
import { openProfessionalReport } from './src/ui/professional-report-dialog';
Object.assign(window, { fixture: { DB, Accounting, Invoices, Transactions, Auth, professionalReport, openProfessionalReport, VisaOnly, UmrahCore_DB } });
"""

with tempfile.TemporaryDirectory() as directory:
    bundle = Path(directory) / "fixture.js"
    subprocess.run(
        ["node_modules/.bin/esbuild", "--bundle", "--keep-names", "--format=iife", "--loader=ts",
         f"--outfile={bundle}"], cwd=ROOT, input=ENTRY, text=True, check=True
    )
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=os.environ.get("ELHAFEZ_TEST_CHROMIUM"),
            args=["--no-sandbox", "--no-zygote", "--single-process", "--disable-gpu"]
        )
        page = browser.new_page(viewport={"width": 390, "height": 844}, accept_downloads=True, service_workers="block")
        page.route("http://elhafez.test/**", lambda route: route.fulfill(path=ROOT / "dist" / route.request.url.split("?", 1)[0].rsplit("/", 1)[-1]) if (ROOT / "dist" / route.request.url.split("?", 1)[0].rsplit("/", 1)[-1]).is_file() else route.abort())
        page.route("**/app.js*", lambda route: route.fulfill(path=bundle, content_type="text/javascript"))
        page.goto("http://elhafez.test/index.html")
        page.wait_for_function("window.fixture?.DB?.data")
        values = page.evaluate("""() => {
          const { DB, Accounting, Invoices, Transactions, Auth, professionalReport } = fixture;
          const admin = { id: 'qa', name: 'مسؤول اختبارات', role: 'admin', active: true, permissions: {all:true} };
          DB.data.users = [admin];
          Auth.user = admin;
          document.getElementById("login").classList.add("hidden");
          DB.data.meta.setupComplete = true;
          const customer = Transactions.addCustomer({name:'عميل وهمي', type:'individual'});
          const treasury = Transactions.createTreasury({name:'خزينة وهمية', type:'cash', currency:'EGP'});
          const create = (amount, date, dueDate) => Invoices.create({
            kind:'customer', partyId:customer.id, partyType:'customer', currency:'EGP',
            date, dueDate, status:'draft',
            lines:[{description:'تجربة', qty:1, price:amount, taxId:'TAX0', accountId:'4200'}]
          });
          const invoice = create(1000, '2026-01-10', '2026-01-20');
          create(9000, '2026-01-10', '2026-01-20');
          Invoices.post(invoice);
          const receipt = Transactions.addReceipt({
            partyType:'customer', partyId:customer.id, treasuryId:treasury.id, invoiceId:invoice.id,
            amount:400, currency:'EGP', date:'2026-02-01', paymentMethod:'cash'
          });
          const report = (type, from, to) => professionalReport(type, { from, to, currency:'' });
          const january = report('arAging', '', '2026-01-31').summary.rows[0];
          const february = report('arAging', '', '2026-02-02').summary.rows[0];
          Accounting.reverse('receipt', receipt.id, 'عكس تجريبي', { date:'2026-03-01' });
          receipt.status = 'void';
          const afterReversal = report('arAging', '', '2026-03-02').summary.rows[0];
          const trial = report('trial', '2026-02-01', '2026-02-02').summary.rows[0];
          const daily = report('dailyClosing', '', '2026-02-01').summary.rows[0];
          const executive = report('executive','2026-01-01','2026-01-31').summary.rows;
          return {january, february, afterReversal, trial, daily, executive};
        }""")
        assert values["january"][:4] == ["EGP", 1000, 0, 1000], values
        assert values["february"][:4] == ["EGP", 1000, 400, 600], values
        assert values["afterReversal"][:4] == ["EGP", 1000, 0, 1000], values
        assert values["trial"][2:4] == [400, 400], values
        assert values["daily"][7] == "لم يتم الجرد", values
        assert values["executive"][0][1] == 1000, values

        visa = page.evaluate("""() => {
          const { DB, Invoices, Transactions, VisaOnly, UmrahCore_DB, professionalReport } = fixture;
          UmrahCore_DB.load();
          const supplier = Transactions.addSupplier({name:'وكيل تجريبي', currency:'SAR'});
          const customer = DB.data.customers.at(-1);
          const groups = [20, 30, 15].map((size, index) => {
            const data = new FormData();
            for (const [key, value] of Object.entries({
              name:'مجموعة ' + index, providerId:supplier.id, party:'customer|' + customer.id,
              currency:'EGP', costCurrency:'SAR', submittedAt:'2026-03-02'
            })) data.set(key, value);
            const rows = Array.from({length:size}, (_, number) => ({
              name:'معتمر ' + index + '-' + number, passport:'00' + index + '-' + number,
              visa:'', mofa:'', sale:String(1000 + number), cost:'100', reference:''
            }));
            return VisaOnly.create(data, rows);
          });
          const first = groups[0];
          const sales = VisaOnly.draftInvoice(first.id);
          const cost = VisaOnly.draftInvoice(first.id,true);
          Invoices.post(sales);
          let blocked = false;
          try { VisaOnly.draftInvoice(first.id); } catch { blocked = true; }
          VisaOnly.update(first.id, [{name:'معتمر 0-0',passport:'000-0',visa:'000123456789012345',mofa:'000987',sale:'',cost:'',reference:''}]);
          const report = professionalReport('visaReconciliation', {from:'2026-03-01',to:'2026-03-31',currency:''});
          return {first:first.id, blocked, groupSizes:groups.map(g => DB.data.umrahVisaItems.filter(x => x.batchId===g.id).length),
            sale:Invoices.total(sales), cost:Invoices.total(cost), currency:cost.currency,
            summary:report.summary.rows[0]};
        }""")
        assert visa["groupSizes"] == [20, 30, 15], visa
        assert visa["blocked"] and visa["sale"] == 20190 and visa["cost"] == 2000 and visa["currency"] == "SAR", visa
        assert visa["summary"][:3] == [1, 1, 0], visa

        work = Workbook()
        work.active.append(["name", "passport number", "visa number", "mofa number"])
        work.active.append(["معتمر 0-0", "000-0", "000123456789012345", "000099"])
        work.active.append(["تعارض 1", "P0002", "002200", "001"])
        work.active.append(["تعارض 2", "P0003", "002200", "002"])
        path = Path(directory) / "visas.xlsx"
        work.save(path)
        page.evaluate("id => fixture.VisaOnly.open(id)", visa["first"])
        page.locator("[data-visa-only-file]").set_input_files(path)
        page.get_by_text("جديد 0 · تحديث 1 · مستبعد 2").wait_for()
        page.locator("#modalForm button[type=submit]").click()
        page.wait_for_function("fixture.DB.data.umrahVisaItems.some(row => row.mofaNo === '000099')")
        page.locator("#modal").wait_for(state="hidden")
        page.evaluate("fixture.openProfessionalReport('arAging')")
        page.locator("#modalForm [name=to]").fill("2026-02-02")
        page.locator("#modalForm button[type=submit]").click()
        page.locator("#printBody table").first.wait_for()
        with page.expect_download() as download:
            page.get_by_role("button", name="تصدير Excel").click()
        workbook = load_workbook(io.BytesIO(Path(download.value.path()).read_bytes()))
        assert workbook["الملخص"]["D2"].value == 600
        assert workbook["الملخص"]["D2"].data_type == "n"
        assert workbook["التفاصيل"]["E2"].value == 1000

        page.set_viewport_size({"width": 1440, "height": 900})
        payload = page.evaluate("async () => (await window.Print.printPayload()).html")
        print_page = browser.new_page()
        print_page.set_content(payload)
        assert print_page.locator("table thead").count() == 2
        assert "تصدير Excel" not in print_page.locator("body").inner_text()
        assert print_page.pdf(format="A4").startswith(b"%PDF")
        browser.close()

print("Passed historical aging, dated reversal, trial balance, daily closing, executive reports, report dialog, PDF and numeric XLSX.")
