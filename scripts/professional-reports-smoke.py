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
import { Currency } from './src/accounting/currency-periods';
import { Transactions } from './src/accounting/transactions';
import { Backup } from './src/documents/attachments-backup';
import { Auth, Security } from './src/security/auth';
import { UmrahCore_Ops } from './src/core/umrah/operations';
import { professionalReports } from './src/reports/professional-data';
import { professionalReport } from './src/reports/professional-data';
import { VisaOnly } from './src/core/umrah/visa-only';
import { VisaOnlyView } from './src/core/umrah/visa-only-view';
import { UmrahCore_DB } from './src/core/umrah/data';
import { openProfessionalReport } from './src/ui/professional-report-dialog';
Object.assign(window, { fixture: { DB, Accounting, Invoices, Transactions, Auth, Backup, Currency, professionalReport, openProfessionalReport, VisaOnly, VisaOnlyView, UmrahCore_DB, UmrahCore_Ops, Security, professionalReports } });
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
        page.route("https://elhafez.test/**", lambda route: route.fulfill(path=ROOT / "dist" / route.request.url.split("?", 1)[0].rsplit("/", 1)[-1]) if (ROOT / "dist" / route.request.url.split("?", 1)[0].rsplit("/", 1)[-1]).is_file() else route.abort())
        page.route("**/app.js*", lambda route: route.fulfill(path=bundle, content_type="text/javascript"))
        page.goto("https://elhafez.test/index.html")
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
          const executiveReport = report('executive','2026-01-01','2026-01-31');
          const executive = executiveReport.summary.rows;
          const revenues = executiveReport.evidence.rows.filter(row => row[2] === 'الحالية' && row[6].includes('الإيرادات المثبتة'));
          if (revenues.reduce((sum,row) => sum + row[5] - row[4],0) !== executive[0][1]) throw Error('Executive evidence does not reconcile');
          if (!executiveReport.evidence.links.every(link => link.startsWith('journal:'))) throw Error('Missing source journal reference');
          return {january, february, afterReversal, trial, daily, executive};
        }""")
        assert values["january"][:4] == ["EGP", 1000, 0, 1000], values
        assert values["february"][:4] == ["EGP", 1000, 400, 600], values
        assert values["afterReversal"][:4] == ["EGP", 1000, 0, 1000], values
        assert values["trial"][2:4] == [400, 400], values
        assert values["daily"][7] == "لم يتم الجرد", values
        assert values["executive"][0][1] == 1000, values

        visa = page.evaluate("""() => {
          const { DB, Invoices, Transactions, Currency, VisaOnly, UmrahCore_DB, professionalReport } = fixture;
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
          Currency.setRate('SAR', 13.25, cost.date, 'qa');
          Invoices.post(cost);
          const supplierResult = professionalReport('saudiAgent', {from:'2026-01-01',to:cost.date,currency:'SAR',providerId:supplier.id});
          const external = professionalReport('saudiAgent', {from:'2026-01-01',to:cost.date,currency:'SAR',providerId:supplier.id,
            externalStatement:[{reference:cost.no,currency:'SAR',debit:2000,credit:0}]});
          let blocked = false;
          try { VisaOnly.draftInvoice(first.id); } catch { blocked = true; }
          VisaOnly.update(first.id, [{name:'معتمر 0-0',passport:'000-0',visa:'000123456789012345',mofa:'000987',sale:'',cost:'',reference:''}]);
          const previousGroups = professionalReport('visaGroupFinance',{from:'2026-03-01',to:'2026-03-31',currency:''});
          if (cost.date > '2026-03-31' && previousGroups.summary.rows.find(row => row[1]===first.no)[6] !== 'غير مثبت') throw Error('Future invoice found in historical group finance');
          const groupsFinance = professionalReport('visaGroupFinance',{from:'2026-03-01',to:cost.date,currency:''});
          const cutoff = {from:'2026-03-01',to:cost.date,currency:''};
          const report = professionalReport('visaReconciliation', cutoff);
          const member = DB.data.umrahVisaItems.find(item => item.salesInvoiceId === sales.id);
          const originalLine = member.salesLineId;
          member.salesLineId = 'missing-test-line';
          const mismatched = professionalReport('visaReconciliation', cutoff);
          if (mismatched.summary.rows[0][7] !== 1 || !mismatched.detail.links.includes(sales.id)) throw Error('Quantity mismatch was not linked to the invoice');
          member.salesLineId = originalLine;
          if (report.summary.rows[0][7] !== 0) throw Error('Valid quantities reported as mismatches');
          return {first:first.id, blocked, groupSizes:groups.map(g => DB.data.umrahVisaItems.filter(x => x.batchId===g.id).length),
            sale:Invoices.total(sales), cost:Invoices.total(cost), currency:cost.currency,
            summary:report.summary.rows[0], profit:groupsFinance.summary.rows.find(row => row[1] === first.no).at(-1), supplier:supplierResult.summary.rows[0], external:external.summary.rows[0]};
        }""")
        assert visa["groupSizes"] == [20, 30, 15], visa
        assert visa["blocked"] and visa["sale"] == 20190 and visa["cost"] == 2000 and visa["currency"] == "SAR", visa
        assert visa["summary"][:4] == [1, 1, 0, 0], visa
        assert visa["profit"] == -6310, visa
        assert visa["supplier"] == ["SAR", 0, 0, 2000, 2000, 0], visa
        assert visa["external"] == [1, 1, 0], visa

        work = Workbook()
        work.active.append(["name", "passport number", "visa number", "mofa number"])
        work.active.append(["معتمر 0-0", "000-0", "000123456789012345", "000099"])
        work.active.append(["تعارض 1", "P0002", "002200", "001"])
        work.active.append(["تعارض 2", "P0003", "002200", "002"])
        path = Path(directory) / "visas.xlsx"
        work.save(path)
        page.evaluate("id => fixture.VisaOnlyView.open(id)", visa["first"])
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

        screenshots = os.environ.get("ELHAFEZ_REPORT_QA_DIR")
        if screenshots:
            page.screenshot(path=Path(screenshots) / "report-mobile.png")
        page.set_viewport_size({"width": 1440, "height": 900})
        payload = page.evaluate("async () => (await window.Print.printPayload()).html")
        print_page = browser.new_page()
        print_page.set_content(payload)
        assert print_page.locator("table thead").count() == 2
        assert "تصدير Excel" not in print_page.locator("body").inner_text()
        pdf = print_page.pdf(format="A4")
        assert pdf.startswith(b"%PDF")
        if screenshots:
            page.screenshot(path=Path(screenshots) / "report-desktop.png")
            (Path(screenshots) / "report-portrait.pdf").write_bytes(pdf)
        landscape_payload = page.evaluate("""async () => {
          fixture.DB.data.settings.printOrientation = 'landscape';
          return (await window.Print.printPayload()).html;
        }""")
        print_page.set_content(landscape_payload)
        print_page.evaluate("""() => {
          const body = document.querySelectorAll("tbody")[1];
          const row = body.firstElementChild;
          for (let i = 0; i < 999; i++) body.append(row.cloneNode(true));
        }""")
        landscape = print_page.pdf(format="A4", landscape=True, prefer_css_page_size=True)
        assert landscape.startswith(b"%PDF") and len(landscape) > len(pdf) * 2
        if screenshots:
            (Path(screenshots) / "report-landscape-1000.pdf").write_bytes(landscape)
        acceptance_dir = os.environ.get("ELHAFEZ_ACCEPTANCE_DIR")
        if acceptance_dir:
            output = Path(acceptance_dir)
            output.mkdir(parents=True, exist_ok=True)
            page.evaluate("""async () => {
              const {DB,Auth,Security,Transactions,Invoices,Currency,UmrahCore_Ops,UmrahCore_DB,VisaOnly} = fixture;
              DB.data.company.name = 'شركة آفاق التجربة للسياحة';
              const admin = Auth.user;
              Object.assign(admin,{username:'demo-admin',mustChangePassword:false,onboardingSeen:true});
              const staff = {id:'demo-sales',name:'موظف مبيعات التجربة',username:'demo-sales',role:'sales',active:true,
                viewCosts:false,permissions:{reports:{view:1,print:1},invoices:{view:1,print:1}},onboardingSeen:true};
              await Security.setPassword(admin,'Demo!Reports83');
              await Security.setPassword(staff,'Demo!Reports83');
              DB.data.users.push(staff);
              const date = new Date().toISOString().slice(0,10);
              const customer = Transactions.addCustomer({name:'النيل للسياحة — نموذج وهمي',type:'company'});
              const agent = Transactions.addAgent({name:'مندوب الصعيد التجريبي'});
              const supplier = Transactions.addSupplier({name:'مورد طيران وفنادق تجريبي',currency:'EGP'});
              const saudi = Transactions.addSupplier({name:'وكيل رحلات المملكة التجريبي',currency:'SAR'});
              const treasury = DB.data.treasuries.find(row=>row.currency==='EGP');
              Currency.setRate('SAR',13.25,date,'qa');
              Currency.setRate('USD',50,date,'qa');
              const program = (name,type,price) => UmrahCore_Ops.createProgram({
                name,programType:type,departureDate:'2026-12-15',returnDate:'2026-12-22',
                capacity:20,currency:'EGP',defaultTreasuryId:treasury.id,holdHours:24,
                priceDouble:price,status:type==='hajj'?'planning':'open'
              });
              const umrah = program('عمرة الشتاء — برنامج رابح','umrah',15000);
              const loss = program('عمرة اقتصادية — برنامج خاسر','umrah',4500);
              program('حج المشاعر — خطة تجريبية','hajj',87000);
              for(const [p,cost] of [[umrah,15000],[loss,11000]]) {
                const hotel=UmrahCore_Ops.addSegment({programId:p.id,type:'hotel',title:'فندق مكة التجريبي',
                  start:'2026-12-15',end:'2026-12-21',nights:6,supplierId:supplier.id,doubleQty:10},true);
                const flight=UmrahCore_Ops.addSegment({programId:p.id,type:'flight',title:'رحلة القاهرة — جدة',
                  start:'2026-12-15',end:'2026-12-15',supplierId:supplier.id,seats:20,route:'CAI → JED'},true);
                UmrahCore_Ops.addSegment({programId:p.id,type:'flight',title:'رحلة جدة — القاهرة',
                  start:'2026-12-22',end:'2026-12-22',supplierId:supplier.id,seats:20,route:'JED → CAI'},true);
                const booking=UmrahCore_Ops.createBooking({programId:p.id,customerId:customer.id,date,
                  adults:2,primaryRoomType:'double',status:'hold',discount:0});
                UmrahCore_Ops.confirmBooking(booking.id);
                const travelers=UmrahCore_DB.data.travelers.filter(row=>row.bookingId===booking.id);
                travelers.forEach((row,index)=>Object.assign(row,{nameAr:'معتمر تجريبي '+p.no+' / '+(index+1),
                  passportNo:'QA-'+p.no+'-00'+index,passportExpiry:'2030-12-31',nationality:'مصري'}));
                UmrahCore_Ops.upsertTicket({travelerId:travelers[0].id,segmentId:flight.id,status:'reserved',
                  pnr:'QA'+p.no,ticketNo:'QA000'+p.no,seat:'1A'});
                const costInvoice=Invoices.create({kind:'supplier',partyId:supplier.id,partyType:'supplier',
                  currency:'EGP',date,status:'draft',costCenterId:p.costCenterId,programId:p.id,
                  lines:[{description:hotel.title,qty:1,price:cost,taxId:'TAX0',accountId:'5100'}]});
                Invoices.post(costInvoice);
                Transactions.addReceipt({partyType:'customer',partyId:customer.id,invoiceId:booking.hostInvoiceId,
                  treasuryId:treasury.id,currency:'EGP',amount:p.id===umrah.id?30000:1000,date,paymentMethod:'cash'});
              }
              const types=DB.data.serviceTypes.filter(row=>row.active!==false);
              Transactions.addService({type:types[0].name,customerId:customer.id,agentId:agent.id,supplierId:saudi.id,
                inventoryMode:'external',accountingRole:'intermediary',sale:500,cost:400,externalCost:400,
                saleCurrency:'USD',costCurrency:'USD',externalCostCurrency:'USD',date,status:'confirmed',
                description:'وساطة حجز طيران — رسوم خدمة ومبلغ لحساب مقدم الخدمة'});
              Transactions.addExpense({date,currency:'EGP',amount:650,mode:'paid',treasuryId:treasury.id,
                taxId:'TAX0',expenseAccountId:'5200',status:'posted',description:'مصروف تشغيل تجريبي'});
              for (const batch of UmrahCore_DB.data.visaBatches.filter(row=>row.kind==='visaOnly')) {
                batch.submittedAt=date;
                const items=UmrahCore_DB.data.visaItems.filter(row=>row.batchId===batch.id);
                items.slice(1,4).forEach((row,index)=>{
                  const traveler=UmrahCore_DB.data.travelers.find(t=>t.id===row.travelerId);
                  VisaOnly.update(batch.id,[{name:traveler.nameAr,passport:traveler.passportNo,
                    visa:'0083'+batch.no.replace(/[^0-9]/g,'')+'00'+index,mofa:'00083'+index,sale:'',cost:'',reference:''}]);
                });
              }
            }""")
            backup = page.evaluate("async () => fixture.Backup.build('backup',{sourceData:fixture.DB.data})")
            import json
            (output / "Elhafez-Demo-Data.erpbackup").write_text(json.dumps(backup,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
            visual = browser.new_page(viewport={"width":1440,"height":900})
            keys = page.evaluate("Object.keys(fixture.professionalReports)")
            evidence = []
            for key in keys:
                page.evaluate("() => { window.Print.close(); window.UI.closeModal(true); }")
                if key == "saudiAgent":
                    page.evaluate("fixture.openProfessionalReport('saudiAgent')")
                    supplier = page.locator('#modalForm [name=providerId] option').all()
                    page.locator('#modalForm [name=providerId]').select_option(supplier[1].get_attribute('value'))
                else:
                    page.evaluate("key => fixture.openProfessionalReport(key)",key)
                start = page.locator('#modalForm [name=from]')
                if start.count():
                    start.fill("2026-01-01")
                page.locator('#modalForm [name=to]').fill("2026-12-31")
                page.locator('#modalForm button[type=submit]').click()
                page.locator('#printBody table').first.wait_for(timeout=4000)
                content = page.evaluate("async () => (await Print.printPayload()).html")
                visual.set_content(content)
                assert visual.locator('table').count()
                evidence.append(key)
                if os.environ.get("ELHAFEZ_ALL_EXPORTS") == "1" or key in {"executive","visaStatus","visaGroupFinance","seasonPerformance","saudiAgent"}:
                    visual.pdf(path=output / f"{key}.pdf",format='A4',prefer_css_page_size=True,print_background=True)
                    page.screenshot(path=output / f"{key}-desktop.png",animations="disabled")
                    with page.expect_download() as download:
                        page.get_by_role('button',name='تصدير Excel').click()
                    download.value.save_as(output / f"{key}.xlsx")
                    page.set_viewport_size({"width":390,"height":844})
                    page.screenshot(path=output / f"{key}-mobile.png",animations="disabled")
                    page.set_viewport_size({"width":1440,"height":900})
            page.evaluate("Print.close(); fixture.openProfessionalReport('executive')")
            page.locator('#modalForm [name=from]').fill("2026-01-01")
            page.locator('#modalForm [name=to]').fill("2026-12-31")
            page.locator('#modalForm button[type=submit]').click()
            journal = page.locator('#printBody [data-report-invoice^="journal:"]').first
            journal.wait_for()
            assert "data-report-invoice" not in page.evaluate("async () => (await Print.printPayload()).html")
            journal.click()
            page.wait_for_function("Print.currentContext?.type === 'journal'")
            page.evaluate("Print.close(); fixture.openProfessionalReport('executive')")
            page.locator('#modalForm [name=from]').fill("2026-01-01")
            page.locator('#modalForm [name=to]').fill("2026-12-31")
            page.locator('#modalForm [name=ink]').select_option('economy')
            page.locator('#modalForm button[type=submit]').click()
            page.set_viewport_size({"width":390,"height":844})
            summary_scroll = page.locator('#printBody .executive-table-scroll').first
            assert summary_scroll.evaluate("(el) => el.scrollWidth <= el.clientWidth + 1")
            dense_scroll = page.locator('#printBody .executive-report-dense .executive-table-scroll').first
            assert dense_scroll.evaluate("(el) => el.scrollWidth > el.clientWidth && el.tabIndex === 0")
            visual.set_content(page.evaluate("async () => (await Print.printPayload()).html"))
            ink = visual.locator('.executive-economy th').first
            assert ink.evaluate("(el) => getComputedStyle(el).backgroundColor") == "rgb(255, 255, 255)"
            assert ink.evaluate("(el) => getComputedStyle(el).color") == "rgb(21, 21, 21)"
            visual.pdf(path=output / "executive-economy.pdf",format='A4',prefer_css_page_size=True,print_background=True)
            page.set_viewport_size({"width":1440,"height":900})
            (output / "reports-verified.json").write_text(json.dumps(evidence),encoding="utf-8")
            page.evaluate("Print.close()")
            restricted = page.evaluate("""() => {
              const admin = fixture.Auth.user;
              fixture.Auth.user=fixture.DB.data.users.find(user=>user.id==='demo-sales');
              try { fixture.professionalReport('executive',{from:'2026-01-01',to:'2026-12-31',currency:''}); return false; }
              catch { return true; }
              finally { fixture.Auth.user=admin; }
            }""")
            permission_matrix = page.evaluate("""() => {
              const {Auth, DB, professionalReport} = fixture;
              const previous = Auth.user;
              const filters = {from:'2026-01-01',to:'2026-12-31',currency:'',
                providerId:DB.data.suppliers.find(row => row.currency === 'SAR')?.id};
              const sensitive = ['executive','supplierCosts','apAging','trial','income','balance','cashflow','gl','journals',
                'dailyClosing','expenses','fx','tax','taxDetail','exposure','treasuryDaily','saudiAgent',
                'programProfitability','seasonPerformance','serviceProfit','serviceLedger','managerExceptions',
                'staffActivity','visaGroupFinance','visaReconciliation','egyptianPartners'];
              const profiles = [
                {id:'qa-manager',role:'manager',viewCosts:true},
                {id:'qa-accountant',role:'accountant',viewCosts:true},
                DB.data.users.find(row => row.id === 'demo-sales'),
                {id:'qa-no-cost-accountant',role:'accountant',viewCosts:false},
              ];
              try {
                return Object.fromEntries(profiles.map(profile => {
                  Auth.user = profile;
                  return [profile.id,Object.fromEntries(sensitive.map(key => {
                    try { professionalReport(key,filters); return [key,'allowed']; }
                    catch (error) {
                      if (!/صلاحية|مسموح/.test(error.message)) throw error;
                      return [key,'denied'];
                    }
                  }))];
                }));
              } finally { Auth.user = previous; }
            }""")
            assert permission_matrix["qa-manager"]["executive"] == "allowed"
            assert permission_matrix["qa-accountant"]["executive"] == "allowed"
            for profile in ("demo-sales", "qa-no-cost-accountant"):
                assert set(permission_matrix[profile].values()) == {"denied"}, permission_matrix[profile]
            (output / "report-permissions.json").write_text(json.dumps(permission_matrix,ensure_ascii=False),encoding="utf-8")
            assert restricted
            page.evaluate("""() => {
              window.reportTestAdmin = fixture.Auth.user;
              fixture.Auth.user = fixture.DB.data.users.find(user => user.id === 'demo-sales');
              fixture.openProfessionalReport('salesCustomer');
            }""")
            page.locator('#modalForm [name=from]').fill("2026-01-01")
            page.locator('#modalForm [name=to]').fill("2026-12-31")
            page.locator('#modalForm button[type=submit]').click()
            page.locator('#printBody table').first.wait_for()
            assert page.locator('#printBody [data-report-xlsx]').count() == 0
            assert "المبيعات" in page.evaluate("async () => (await Print.printPayload()).html")
            page.evaluate("Print.close(); fixture.Auth.user = window.reportTestAdmin; delete window.reportTestAdmin")
        baseline = subprocess.check_output(["git", "show", "a2b7b5e:dist/app.js"], cwd=ROOT)
        old_bundle = baseline + b"\n;globalThis.oldFixture={DB,Auth,Invoices,Transactions,Backup,DataStore};"
        old = browser.new_page(service_workers="block")
        old.route("https://elhafez.test/**", lambda route: route.fulfill(
            path=ROOT / "dist/index.html", content_type="text/html"
        ) if route.request.url.endswith("/index.html") else route.abort())
        old.route("**/app.js*", lambda route: route.fulfill(body=old_bundle, content_type="text/javascript"))
        old.goto("https://elhafez.test/index.html")
        old.wait_for_function("oldFixture?.DB?.durableRevision > 0 && oldFixture.DB.durableRevision === oldFixture.DB.saveRevision && !oldFixture.DB.pendingSaves")
        old_backup = old.evaluate("""async () => {
          const {DB,Auth,Invoices,Transactions,Backup} = oldFixture;
          DB.data.meta.setupComplete = true;
          Auth.user = {id:'old-qa',name:'QA قديم',role:'admin',active:true,permissions:{all:true}};
          DB.data.users = [Auth.user];
          const customer = Transactions.addCustomer({name:'عميل نسخة قديمة', type:'individual'});
          const invoice = Invoices.create({kind:'customer', partyId:customer.id, partyType:'customer',
            currency:'EGP', date:'2026-03-01', dueDate:'2026-04-01', status:'draft',
            lines:[{description:'بيانات استعادة اختبارية',qty:1,price:1250,taxId:'TAX0',accountId:'4200'}]});
          Invoices.post(invoice);
          return {invoiceId:invoice.id, backup:await Backup.build('backup',{sourceData:DB.data})};
        }""")
        updated = browser.new_page(service_workers="block")
        updated.route("https://elhafez.test/**", lambda route: route.fulfill(
            path=ROOT / "dist/index.html", content_type="text/html"
        ) if route.request.url.endswith("/index.html") else route.abort())
        updated.route("**/app.js*", lambda route: route.fulfill(path=bundle, content_type="text/javascript"))
        updated.goto("https://elhafez.test/index.html")
        updated.wait_for_function("fixture?.DB?.durableRevision > 0 && fixture.DB.durableRevision === fixture.DB.saveRevision && !fixture.DB.pendingSaves")
        current_backup = updated.evaluate("""async ({invoiceId,backup}) => {
          const {Backup,DB} = fixture;
          const file = new File([JSON.stringify(backup)], 'baseline.json', {type:'application/json'});
          const parsed = await Backup.read(file);
          await Backup.restorePackage(parsed);
          if (!DB.data.invoices.some(inv => inv.id === invoiceId && inv.status !== 'draft')) throw Error('Original invoice missing');
          return Backup.build('backup',{sourceData:DB.data});
        }""", old_backup)
        rollback = browser.new_page(service_workers="block")
        rollback.route("https://rollback.elhafez.test/**", lambda route: route.fulfill(
            path=ROOT / "dist/index.html", content_type="text/html"
        ) if route.request.url.endswith("/index.html") else route.abort())
        rollback.route("**/app.js*", lambda route: route.fulfill(body=old_bundle, content_type="text/javascript"))
        rollback.goto("https://rollback.elhafez.test/index.html")
        rollback.wait_for_function("async () => window.oldFixture?.DB?.data && !oldFixture.DB.pendingSaves && Number((await oldFixture.DataStore.localGet())?.meta?.storageRevision || 0) === oldFixture.DB.durableRevision")
        returned = rollback.evaluate("""async ({backup,id}) => {
          const {Backup,DB} = oldFixture;
          const file = new File([JSON.stringify(backup)], 'upgraded.json', {type:'application/json'});
          const parsed = await Backup.read(file);
          await Backup.restorePackage(parsed);
          return DB.data.invoices.some(inv => inv.id === id);
        }""", {"backup":current_backup, "id":old_backup["invoiceId"]})
        assert returned
        browser.close()

print("Passed historical aging, dated reversal, trial balance, daily closing, executive reports, 65 visa records, supplier statement matching, XLSX import/export, PDF, and bidirectional backup restoration.")
