"""ERP replacement acceptance. Isolated browser data; never touches company data."""
import asyncio, functools, http.server, json, os, pathlib, threading
from playwright.async_api import async_playwright
ROOT = pathlib.Path(__file__).resolve().parents[1]
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
async def main():
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT/'dist')))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        async with async_playwright() as p:
            browser = await p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH'), headless=True, args=['--no-sandbox', '--disable-dev-shm-usage'])
            page = await browser.new_page(viewport={'width':1440,'height':960})
            errors=[]
            page.on('pageerror', lambda e: errors.append(str(e)))
            await page.goto(f'http://127.0.0.1:{server.server_port}/', wait_until='networkidle')
            await page.evaluate('''()=>{DB.data=deep(Seed);DB.data.meta.setupComplete=true;DB.ensure();Auth.user={id:'ux-review',name:'أحمد محمد',role:'admin',active:true,onboardingSeen:true,permissions:{all:true},allowedBranchIds:[]};DB.data.users=[Auth.user];DB.data.company.name='ELHAFEZ TOURISM';document.getElementById('login').classList.add('hidden');document.getElementById('app').classList.remove('hidden');UI.init()}''')
            result=await page.evaluate('''async()=>{
                const check=(v,m)=>{if(!v)throw Error(m)}, routes=[];
                for(const ws of UI.workspaces()){
                    UI.openWorkspace(ws.id);check(!!document.querySelector('#nav [data-main-home]'),'classic sidebar home');
                    for(const route of ws.pages){if(!Auth.can(route))continue;UI.openPage(route);check(UI.current===route,'route denied: '+route);check(!!document.querySelector('#pages .page'),'missing '+route);routes.push(route)}
                }
                check(!!document.querySelector('#globalUpBtn'),'classic top bar');
                check(UI.workspaceForPage('customers').id==='sales'&&UI.workspaceForPage('agents').id==='sales','customers and agents retained');
                check(UI.workspaceForPage('reports').id==='control','classic reports workspace');
                const navigation = UI.workspaces().flatMap(w=>w.pages);
                for (const route of ['crm','umrah-seasons','umrah-costing','umrah-booking-new','umrah-visas','umrah-transport','umrah-control']) {
                    check(!navigation.includes(route),'operational route visible: '+route);
                }
                for (const route of ['assets','loans','budgets','cheques']) {
                    check(UI.workspaceForPage(route).id==='finance','finance route ownership: '+route);
                }
                check(UI.workspaceForPage('suppliers').id==='procurement'&&UI.workspaceForPage('umrah-contracts').id==='procurement','classic purchasing and shared contracts');
                check(UI.workspaceForPage('activity').id==='admin','manager activity in admin');
                UI.openPage('umrah-programs');
                document.querySelector('#pages [data-umrah-form-call="program"]:not([data-umrah-form-id])').click();
                check(!!document.querySelector('#modalBody [name="name"]'),'program form opens directly');
                check(!document.querySelector('#modalBody details.form-section').open,'optional program fields folded');
                document.querySelector('#modalBody [name="name"]').value='برنامج قبول محاسبي';
                document.querySelector('#modalBody [name="priceQuad"]').value='25000';
                const form = document.querySelector('#modalForm');
                await form.onsubmit({target:form, preventDefault(){}});
                check(DB.data.umrahPrograms.some(p=>p.name==='برنامج قبول محاسبي'&&p.pricing.quad===25000),'program saved through normal form');
                check(!document.getElementById('modal').classList.contains('show'),'modal closed after save');
                const date = today();
                const customer = Transactions.addCustomer({name:'عميل اختبار دورة العمرة'});
                const supplier = Transactions.addSupplier({name:'مورد اختبار دورة العمرة',currency:'EGP'});
                const treasury = Transactions.createTreasury({name:'خزنة الاختبار',type:'cash',currency:'EGP',opening:100000,date,silent:true});
                const program = UmrahCore_Ops.createProgram({
                    name:'عمرة اختبار الحسابات',programType:'umrah',departureDate:date,returnDate:date,
                    defaultTreasuryId:treasury.id,capacity:10,currency:'EGP',priceSingle:50000,requirementsConfigured:'1'
                });
                UmrahCore_Ops.setProgramStatus(program.id,'open');
                UI.openPage('umrah-bookings');
                document.querySelector('#pages [data-umrah-form-call="booking"]:not([data-umrah-form-id])').click();
                const bookingForm = document.querySelector('#modalForm');
                check(!bookingForm.querySelector('details.form-section').open,'optional booking fields folded');
                for (const [name,id] of [['customerId',customer.id],['programId',program.id]]) {
                    const picker = bookingForm.querySelector(`[name="${name}"]`).closest('.smart-picker');
                    const input = picker.querySelector('.picker-input');
                    input.focus();
                    picker.querySelector(`[data-value="${id}"]`).click();
                }
                bookingForm.querySelector('[name="status"]').value='confirmed';
                bookingForm.querySelector('[name="primaryRoomType"]').value='single';
                bookingForm.querySelector('[name="travelerNames"]').value='أحمد المسافر';
                await bookingForm.onsubmit({target:bookingForm,preventDefault(){}});
                const booking = DB.data.umrahBookings.find(b=>b.programId===program.id);
                check(booking&&DB.data.umrahTravelers.some(t=>t.bookingId===booking.id&&t.nameAr==='أحمد المسافر'),'booking saved with traveler name through single form');
                const sale = DB.data.invoices.find(i=>i.id===booking.hostInvoiceId);
                check(sale&&Invoices.total(sale)===50000,'booking posted one 50,000 sales invoice');
                const receipt = Transactions.addReceipt({date,partyType:'customer',partyId:customer.id,
                    treasuryId:treasury.id,invoiceId:sale.id,currency:'EGP',amount:30000});
                check(Invoices.remaining(sale)===20000,'booking payment leaves 20,000');
                const cost = Invoices.create({date,kind:'supplier',partyType:'supplier',partyId:supplier.id,
                    programId:program.id,costCenterId:program.costCenterId,currency:'EGP',
                    lines:[{description:'تكلفة خدمة عمرة',qty:1,price:35000,taxId:'TAX0',accountId:'5110'}]});
                Invoices.post(cost);
                Transactions.addPayment({date,partyType:'supplier',partyId:supplier.id,
                    treasuryId:treasury.id,invoiceId:cost.id,currency:'EGP',amount:10000});
                check(Invoices.remaining(cost)===25000,'supplier payment leaves 25,000');
                check(Commercial.programProfit(program.id).profit===15000,'posted program profit 15,000');
                const comparison = CommercialPages.programProfitability();
                check(comparison.includes(program.name)&&comparison.includes('ربح متوقع')&&comparison.includes('ربح محقق'),'program comparison shows forecast and posted profit');
                const agent = Transactions.addAgent({name:'مندوب اختبار العمرة'});
                const commission = {id:iid(),no:'COMM-QA',sourceType:'umrah-booking',sourceId:booking.id,
                    agentId:agent.id,amount:1000,currency:'EGP',status:'pending',date};
                DB.data.commissions.push(commission);
                Transactions.approveCommission(commission.id);
                const commissionReport = CommercialPages.programProfitability();
                check(commissionReport.includes(money(14000,'EGP'))&&commissionReport.includes(money(1000,'EGP')),'program report includes posted commission once');
                Accounting.reverse('commission',commission.id,'عكس عمولة الاختبار');
                check(CommercialPages.programProfitability().includes(money(15000,'EGP')),'reversed commission no longer reduces program profit');
                check(Accounting.treasuryBalance(treasury.id)===120000,'cash from receipt and payment');
                Transactions.voidReceipt(receipt.id,'عكس سند الاختبار');
                check(Invoices.remaining(sale)===50000,'reversing receipt restores balance');
                check(DB.data.invoices.filter(i=>i.kind==='customer'&&i.programId===program.id).length===1,'no duplicate sales invoice');
                UI.openPage('services');
                Forms.openService({customerId:customer.id,supplierId:supplier.id});
                const serviceForm = document.querySelector('#modalForm');
                check(!serviceForm.querySelector('details.form-section').open,'service inventory options folded');
                check(serviceForm.querySelector('[name="inventoryMode"]').value==='external','new service defaults to external purchase');
                serviceForm.querySelector('[name="sale"]').value='3000';
                serviceForm.querySelector('[name="cost"]').value='2000';
                serviceForm.querySelector('[name="description"]').value='خدمة اختبار شراء مباشر';
                serviceForm.querySelector('[name="status"]').value='confirmed';
                const ordersBefore = DB.data.purchaseOrders.length;
                await serviceForm.onsubmit({target:serviceForm,preventDefault(){}});
                const service = DB.data.services.find(x=>x.description==='خدمة اختبار شراء مباشر');
                check(service&&service.customerInvoiceId&&service.supplierInvoiceId,'direct purchase creates customer and supplier invoices');
                UI.openPage('services');
                const journalCount = DB.data.journals.length;
                document.querySelector(`[data-operation-file="service"][data-operation-id="${service.id}"]`).click();
                let operation = document.querySelector('[data-operation-finance]');
                check(operation.querySelectorAll('[data-print-invoice]').length===2,'links both original service invoices');
                operation.querySelector('[data-operation-invoice="supplier"]').click();
                check(UI.current==='invoices'&&UI.focusId===service.supplierInvoiceId
                    &&document.querySelector(`[data-print-invoice="${service.supplierInvoiceId}"]`),'supplier invoice opens in the original supplier invoices list');
                Pages.openOperationFile('service',service.id);
                operation=document.querySelector('[data-operation-finance]');
                check(operation.querySelector('[data-clean-action="invoiceReceipt"]').dataset.cleanId===service.customerInvoiceId,'collection uses original invoice');
                check(operation.querySelector('[data-clean-action="invoicePayment"]').dataset.cleanId===service.supplierInvoiceId,'payment uses original invoice');
                document.querySelector('[data-operation-finance] [data-clean-action="invoiceReceipt"]').click();
                await new Promise(resolve=>setTimeout(resolve,30));
                check(document.querySelector('#modalForm [name="invoiceId"]')?.value===service.customerInvoiceId,'original receipt form is prefilled');
                UI.closeModal(true);
                Pages.openOperationFile('umrah-booking',booking.id);
                operation=document.querySelector('[data-operation-finance]');
                check(operation.querySelector(`[data-print-invoice="${sale.id}"]`),'booking links original sales invoice');
                check(operation.querySelector(`[data-clean-action="printVoucher"][data-clean-id="${receipt.id}"]`),'booking keeps reversal trace');
                check(!operation.querySelector(`[data-print-invoice="${cost.id}"]`),'shared program cost is not attributed to individual booking');
                check(DB.data.journals.length===journalCount,'opening financial files is read-only');
                UI.closeModal(true);
                const financeAdmin=Auth.user;
                Auth.user={id:'qa-limited',role:'sales',active:true,viewCosts:false,permissions:{services:{view:true},invoices:{view:true,print:true}},customPermissions:true};
                Pages.openOperationFile('service',service.id);
                operation=document.querySelector('[data-operation-finance]');
                check(operation&&!operation.querySelector(`[data-print-invoice="${service.supplierInvoiceId}"]`)&&!operation.textContent.includes('التكلفة المسجلة'),'restricted sales cannot see service costs');
                Auth.user=financeAdmin;

                UI.closeModal(true);
                check(DB.data.purchaseOrders.length===ordersBefore,'direct purchase skipped purchase order');
                const simpleProgram = DB.data.umrahPrograms.find(p=>p.name==='برنامج قبول محاسبي');
                UmrahCore_Ops.setProgramStatus(simpleProgram.id,'open');
                check(simpleProgram.status==='open'&&!DB.data.umrahProgramSegments.some(segment=>segment.programId===simpleProgram.id),'simple program opens without operating segments');
                const netBefore=Accounting.accountBalance('4200').net,expenseBefore=Accounting.accountBalance('5100').net;
                const brokerage=Transactions.addService({type:service.type,customerId:customer.id,supplierId:supplier.id,
                    accountingRole:'intermediary',inventoryMode:'external',status:'confirmed',sale:20000,cost:18000,
                    saleCurrency:'EGP',costCurrency:'EGP',date});
                const collecting=DB.data.invoices.find(i=>i.id===brokerage.customerInvoiceId);
                const payable=DB.data.invoices.find(i=>i.id===brokerage.supplierInvoiceId);
                check(Invoices.total(collecting)===20000&&Invoices.total(payable)===18000,'brokerage creates linked collection and payable documents');
                check(Accounting.accountBalance('4200').net-netBefore===-2000&&Accounting.accountBalance('5100').net===expenseBefore,'only brokerage fee reaches profit and loss');
                check(Accounting.accountBalance('2760').net===0&&!brokerage.commissionId,'clearing balances and commission is not duplicated');
                const collection=Transactions.addReceipt({date,partyType:'customer',partyId:customer.id,treasuryId:treasury.id,invoiceId:collecting.id,currency:'EGP',amount:20000});
                const remittance=Transactions.addPayment({date,partyType:'supplier',partyId:supplier.id,treasuryId:treasury.id,invoiceId:payable.id,currency:'EGP',amount:18000});
                check(Invoices.remaining(collecting)===0&&Invoices.remaining(payable)===0,'brokerage documents settle in full separately');
                Transactions.voidPayment(remittance.id,'عكس سداد الوساطة');
                Transactions.voidReceipt(collection.id,'عكس تحصيل الوساطة');
                Transactions.cancelService(brokerage.id,'إلغاء اختبار الوساطة');
                check(Accounting.accountBalance('4200').net===netBefore&&Accounting.accountBalance('2760').net===0,'brokerage cancellation reverses net revenue and clearing');
                Currency.setRate('USD',50,date);
                const fxSupplier=Transactions.addSupplier({name:'مورد وساطة أجنبي',currency:'USD'});
                const fxBrokerage=Transactions.addService({type:service.type,customerId:customer.id,supplierId:fxSupplier.id,
                    accountingRole:'intermediary',inventoryMode:'external',status:'confirmed',sale:20000,cost:360,
                    saleCurrency:'EGP',costCurrency:'USD',saleTaxId:'VAT14',date});
                const taxed=DB.data.invoices.find(i=>i.id===fxBrokerage.customerInvoiceId);
                const fxPayable=DB.data.invoices.find(i=>i.id===fxBrokerage.supplierInvoiceId);
                check(Invoices.total(taxed)===20280&&Invoices.total(fxPayable)===360&&fxPayable.currency==='USD','tax is applied to the 2,000 fee and the 360 USD payable stays in its own currency');
                check(Accounting.accountBalance('4200').net-netBefore===-2000&&Accounting.accountBalance('2760').net===0,'FX brokerage posts net revenue and clears supplier share');
                const dollarTreasury=Transactions.createTreasury({name:'خزنة الدولار',type:'cash',currency:'USD',opening:1000,date,silent:true});
                const fxPayment=Transactions.addPayment({date,partyType:'supplier',partyId:fxSupplier.id,
                    treasuryId:dollarTreasury.id,invoiceId:fxPayable.id,currency:'USD',amount:180});
                check(Invoices.remaining(fxPayable)===180,'partial supplier settlement preserves foreign balance');
                Pages.openOperationFile('service',fxBrokerage.id);
                operation=document.querySelector('[data-operation-finance]');
                check(operation.textContent.includes('عمولة الوساطة')&&operation.textContent.includes(money(2000,'EGP'))
                    &&operation.textContent.includes(money(280,'EGP')),'financial file shows the recorded brokerage fee and tax in the sale currency');
                check(operation.querySelector('[data-clean-action="invoicePayment"]').dataset.cleanAmount==='180'
                    &&operation.textContent.includes(money(180,'USD')),'financial file shows remaining payable in supplier currency');
                UI.closeModal(true);
                Transactions.voidPayment(fxPayment.id,'عكس سداد الوساطة بالعملة الأجنبية');
                const abortRevaluation = new Error('fixture rollback');
                let revaluation;
                try {
                    DB.atomic('brokerageRevaluationTest',()=>{
                        Currency.setRate('USD',51,date);
                        revaluation=Accounting.fxRevalue(date);
                        throw abortRevaluation;
                    });
                } catch (error) {
                    if (error!==abortRevaluation) throw error;
                }
                check(revaluation.some(row=>row.accountId==='2100'&&row.partyId===fxSupplier.id)&&
                    !revaluation.some(row=>row.accountId==='2760'),'FX rate movement affects supplier liability and skips brokerage clearing');
                Transactions.cancelService(fxBrokerage.id,'إلغاء اختبار الوساطة والضريبة');
                check(Accounting.accountBalance('4200').net===netBefore&&Accounting.accountBalance('2760').net===0,'taxed FX brokerage reversed');
                UI.openPage('umrah-bookings');
                check(!!document.querySelector('#pages [data-umrah-wizard-start]'),'booking opens from list');
                UI.openPage('umrah-costing');
                check(UI.current==='umrah-costing','historical costing link retained');
                UI.backHome();
                check(!document.querySelector('#pages .portal-shell [data-clean-action="newInvoice"], #pages .portal-shell [data-form-open="receipt"], #pages .portal-shell [data-form-open="payment"]'),'home entry actions removed');
                let openedLicense=false;
                window.NativeShell={hasOfflineLicense:()=>true,openOfflineLicense:()=>{openedLicense=true}};
                UI.renderCurrent();
                check(!document.querySelector('#pages [data-offline-license]'),'licensed home has no license shortcut');
                UI.openPage('settings');
                document.querySelector('#settings-license [data-offline-license]').click();
                check(openedLicense,'licensed Android settings open native license status');
                check(!document.querySelector('#refreshLicenseBtn'),'offline settings hide server refresh');
                delete window.NativeShell;
                UI.renderCurrent();
                check(!document.querySelector('#pages [data-offline-license]')&&document.querySelector('#refreshLicenseBtn'),'web settings retain server license controls');
                UI.openPage('quotations');Forms.open('quotation');
                let more=document.querySelector('#modalBody details.commercial-more');
                check(more&&!more.open,'quotation optional fields initially folded');
                check(!!more.querySelector('[name="limitDate"]'),'quotation validity retained');
                check(document.querySelectorAll('#commercialLines .commercial-line').length===1,'quotation one starter line');
                UI.closeModal(true);
                UI.openPage('purchaseorders');Forms.open('purchaseOrder');
                more=document.querySelector('#modalBody details.commercial-more');
                check(more&&!more.open,'purchase order optional fields initially folded');
                check(!!more.querySelector('[name="externalRef"]'),'supplier reference retained');
                UI.closeModal(true);
                UI.openPage('users');Forms.open('user');
                const roleChoice=document.querySelector('#modalBody [name="role"]'),costChoice=document.querySelector('#modalBody [name="viewCosts"]');
                check(!!roleChoice&&!!costChoice,'role and cost permission selectors');
                check(roleChoice.value==='accountant'&&costChoice.value==='true','new accountant default');
                roleChoice.value='sales';roleChoice.dispatchEvent(new Event('change',{bubbles:true}));
                check(costChoice.value==='false','new salesperson cannot inherit cost visibility');
                roleChoice.value='cashier';roleChoice.dispatchEvent(new Event('change',{bubbles:true}));
                check(costChoice.value==='true','cashier allowed to operate treasury by default');
                UI.closeModal(true);
                UI.openPage('receipts');Forms.open('receipt',{partyType:'customer',partyId:'customer-demo'});await new Promise(r=>setTimeout(r,30));
                let account=document.querySelector('#modalBody [name="creditAccountId"]'),reference=document.querySelector('#modalBody [name="partyRef"]');
                check(!!account&&!!reference,'shared receipt fields rendered');
                check(account.closest('.field').hidden&&!account.required,'no redundant counter account on customer receipt');
                reference.value='other|';Forms.toggleVoucherCounterAccount();
                check(!account.closest('.field').hidden&&account.required,'other receipt requires counter account');
                reference.value='customer|customer-demo';Forms.toggleVoucherCounterAccount();
                check(account.closest('.field').hidden&&!account.required,'customer restored without manual ledger field');
                UI.closeModal(true);
                UI.openPage('payments');Forms.open('payment',{partyType:'supplier',partyId:'supplier-demo'});await new Promise(r=>setTimeout(r,30));
                account=document.querySelector('#modalBody [name="debitAccountId"]');reference=document.querySelector('#modalBody [name="partyRef"]');
                check(account.closest('.field').hidden&&!account.required,'supplier payment has no redundant counter account');
                reference.value='other|';Forms.toggleVoucherCounterAccount();
                check(!account.closest('.field').hidden&&account.required,'other payment requires debit account');
                UI.closeModal(true);
                UI.openPage('customers');const host=document.getElementById('pages');
                host.innerHTML=UI.table(['الاسم','القيمة','الإجراءات'],Array.from({length:31},(_,i)=>`<tr><td>عميل ${i}</td><td>${i}</td><td>فتح</td></tr>`));
                const card=host.querySelector('.table-card'), table=card.querySelector('table'), input=card.querySelector('[data-ui-table-column="1"]');
                input.checked=false;input.dispatchEvent(new Event('change',{bubbles:true}));check(table.rows[0].cells[1].hidden,'column not hidden');
                UI.pageTable(card.dataset.lazyTable,1,card.querySelector('[data-ui-page-dir="1"]'));check(table.rows[1].cells[1].hidden,'page lost column selection');
                const before=table.rows[1].cells[0].textContent;check(before==='عميل 25','page next');
                UI.restoreTableColumns(table);check(!table.rows[0].cells[2].hidden,'actions hidden');
                const admin=Auth.user;Auth.user={id:'ux-sales',role:'sales',active:true,permissions:{...Object.fromEntries([...UI.workspaces().flatMap(w=>w.pages),'journal','reports','settings'].map(p=>[p,{view:false}])),customers:{view:true},'umrah-bookings':{view:true}},customPermissions:true};
                check(!Auth.can('journals','approve'),'finance privilege');check(!UI.workspaces().some(w=>w.id==='finance'),'finance visible');
                UI.openPage('customers');UI.openPage('journals');check(UI.current==='customers','unauthorized navigation');Auth.user=admin;UI.openPage('umrah-bookings');document.getElementById('toast').classList.remove('show');
                return {routes:routes.length,columnPersistence:true,pageNavigation:true,procurementOwnership:true,roleIsolation:true,programFormSaved:true,bookingAccounting:true,directServicePurchase:true};
            }''')
            await page.wait_for_timeout(300)
            if os.environ.get('UX_SCREENSHOT_DIR'):
                dest=pathlib.Path(os.environ['UX_SCREENSHOT_DIR']);dest.mkdir(parents=True,exist_ok=True)
                await page.screenshot(path=str(dest/'desktop.png'),full_page=True)
            await page.set_viewport_size({'width':390,'height':844})
            await page.evaluate('UI.setSidebarOpen(true)')
            await page.wait_for_timeout(300)
            assert await page.evaluate('''()=>{const b=document.querySelector('#nav .nav-btn'),r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}'''), 'mobile backdrop blocks sidebar'
            await page.evaluate('UI.setSidebarOpen(false)')
            if os.environ.get('UX_SCREENSHOT_DIR'):
                await page.screenshot(path=str(dest/'mobile.png'),full_page=True)
            assert not errors,errors
            print(json.dumps({'ok':True,**result,'mobileSidebarAccessible':True,'pageErrors':errors},ensure_ascii=False,indent=2))
            await browser.close()
    finally: server.shutdown()
asyncio.run(main())
