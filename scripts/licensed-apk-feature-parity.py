#!/usr/bin/env python3
"""Fail licensed customer release if restored v32.5.82 capabilities disappear.

This is a presence gate, not functional acceptance; run Android and financial QA too.
"""
import re
import sys
import zipfile

with zipfile.ZipFile(sys.argv[1]) as apk:
    app = apk.read("assets/public/app.js").decode("utf-8")
    css = apk.read("assets/public/styles.css").decode("utf-8")
    dex = b"\n".join(apk.read(n) for n in apk.namelist()
                     if re.fullmatch(r"classes[0-9]*\.dex", n))

checks = {
    "native Telegram bridge": all(x in dex for x in [
        b"telegramConnect", b"telegramDisconnect", b"telegramSend", b"telegramLinkedSince",
        b"https://api.telegram.org/bot"]),
    "direct Telegram controls": all(x in app for x in [
        "data-telegram-connect", "data-telegram-filter-save", "data-telegram-test",
        "data-telegram-flush", "data-telegram-unlink", "telegramAvailable",
        "telegramRegistration", "erp:telegram-result"]),
    "invoice and voucher lifecycle": all(x in app for x in [
        "data-clean-action=\"invoiceDetails\"", "data-clean-action=\"voucherDetails\"",
        "openInvoiceDetails", "openVoucherDetails", "bookingFinancialSummary",
        "partyFinancialSummary"]),
    "activity audit and draft/share logging": all(x in app for x in [
        "activityTelegramMessage", "share-whatsapp", "إنشاء مسودة", "تعديل مسودة"]),
    "restored styles": all(x in css for x in [
        ".telegram-settings", ".telegram-filter-types", ".invoice-lifecycle",
        ".mode-choice .mode-selected-mark", ".activity-feed"]),
    "new reports and visa workflows": all(x in app for x in [
        "professionalReports", "reportWorkbook", "openProfessionalReport",
        "VisaOnlyView", "invoicePaymentSummary", "invoice-paid-amount"]),
    "license screen": b"LicenseScreen" in dex,
}
for name, passed in checks.items():
    print(("PASS " if passed else "FAIL ") + name)
if not all(checks.values()):
    sys.exit("Licensed release blocked: recovered functionality or report modules are absent.")
