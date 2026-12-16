"""Unit tests for Cosmonaut International School offline/cloud Fee Excel workbook format."""

from __future__ import annotations

from decimal import Decimal

from app.modules.finance.excel_sync import (
    build_autofilled_fee_xlsx,
    format_unmatched_critical_alert,
    parse_class_and_section,
    parse_fee_workbook,
    parse_payment_installments,
)


def test_parse_class_and_section_variants() -> None:
    assert parse_class_and_section("Nursery (U)") == ("Nursery", "Uranus")
    assert parse_class_and_section("Nursery (N)") == ("Nursery", "Neptune")
    assert parse_class_and_section("Lkg(U)") == ("LKG", "Uranus")
    assert parse_class_and_section("Ukg (N)") == ("UKG", "Neptune")
    assert parse_class_and_section("1st (N) (2ND  - U)") == ("1st", "Neptune")
    assert parse_class_and_section("8th (U) ") == ("8th", "Uranus")
    assert parse_class_and_section("10th") == ("10th", "A")


def test_parse_payment_installments_and_clerk_date_typos() -> None:
    inst = parse_payment_installments("17-09-2026 (10000) + 18/11/2026(10000)", Decimal("20000.00"))
    assert inst == [
        {"date": "2026-09-17", "amount": Decimal("10000.00")},
        {"date": "2026-11-18", "amount": Decimal("10000.00")},
    ]

    typos = parse_payment_installments(
        "01-07-2026 (5000) +25/09/20206 (10000)+ 04-10-2026v(5000)", Decimal("20000.00")
    )
    assert len(typos) == 3
    assert typos[1] == {"date": "2026-09-25", "amount": Decimal("10000.00")}
    assert typos[2] == {"date": "2026-10-04", "amount": Decimal("5000.00")}

    serial = parse_payment_installments("46314", Decimal("24000.00"))
    assert serial == [{"date": "2026-10-19", "amount": Decimal("24000.00")}]


def test_parse_school_fee_workbook_csv_format() -> None:
    hdr = (
        "Sr NO.,Name,Father Name,Contact ,Village,Class,Siblings,"
        "Previous Balance,Opening Balance,Date,Paid Fess,Pending Fees,Mode,ERP,,"
    )
    r_aahan = "1,Aahan,Mukesh,9996613930,Jamal,Nursery (U),,,25800,15-07-2026,22000,3800,Online,,,"
    r_blank = "5,Anvika,Sandeep,9996277803,Kutiana Dhani,Nursery (U),,,,,,0,,,,"
    r_arman = (
        "7,Arman,Ajit,7988397988,Ludesar,Nursery (N),,,25800,"
        "18-04-2026 (12500) + 31/10/2026 (12500),25000,800,Online,800 DISCOUNT, ,"
    )
    r_jayant = (
        "21,Jayant,Ajit,9896413008,Nirban,Nursery (N),,0,25800,"
        "04-08-2026 (15000) + 13/11/2026 (11000),26000,-200,Cash,200 extra ,,"
    )
    r_navya = (
        "388,Navya (V),Vinod Kumar,89307 31777,Rupawas,4th (N),,,27000,"
        "19-05-2026 (20000) + 09/12/2026 (7000),270000,-243000,Cash,,,"
    )
    r_left = (
        "563,Neelam,Sh. Dharamvir,9813371660,Arniawali,6th (U),,,33700,"
        "05-02-2026 (10000) +31-08-2026 (3000),13000,20700,Cash,01-09-2026 Left,,"
    )
    r_tot = " ,,,,,,,,21492600,,14626650,6865950,,,,"

    sample_csv = "\n".join([hdr, r_aahan, r_blank, r_arman, r_jayant, r_navya, r_left, r_tot])
    parsed = parse_fee_workbook(sample_csv.encode("utf-8"))
    rows = {r["student_name"]: r for r in parsed["rows"]}

    assert set(rows.keys()) == {"Aahan", "Arman", "Jayant", "Navya (V)"}

    assert rows["Aahan"]["class_name"] == "Nursery"
    assert rows["Aahan"]["section_name"] == "Uranus"
    assert rows["Aahan"]["net_amount"] == Decimal("25800.00")
    assert rows["Aahan"]["paid_amount"] == Decimal("22000.00")
    assert rows["Aahan"]["balance"] == Decimal("3800.00")
    assert rows["Aahan"]["payment_method"] == "upi"

    assert rows["Arman"]["gross_amount"] == Decimal("25800.00")
    assert rows["Arman"]["concession_amount"] == Decimal("800.00")
    assert rows["Arman"]["net_amount"] == Decimal("25000.00")
    assert rows["Arman"]["paid_amount"] == Decimal("25000.00")
    assert rows["Arman"]["balance"] == Decimal("0.00")

    # Negative pending / extra misc ('200 extra' -> misc=200, net=26000, paid=26000, bal=0)
    assert rows["Jayant"]["misc_amount"] == Decimal("200.00")
    assert rows["Jayant"]["net_amount"] == Decimal("26000.00")
    assert rows["Jayant"]["paid_amount"] == Decimal("26000.00")
    assert rows["Jayant"]["balance"] == Decimal("0.00")

    # Clerk 10x extra-zero Paid Fess typo (270000 corrected to 27000 from installments)
    assert rows["Navya (V)"]["net_amount"] == Decimal("27000.00")
    assert rows["Navya (V)"]["paid_amount"] == Decimal("27000.00")
    assert rows["Navya (V)"]["balance"] == Decimal("0.00")


def test_sparse_missing_fields_and_autofilled_xlsx_roundtrip() -> None:
    # Row missing Admission No AND Student Name, but having Father + Contact + Fee columns
    hdr = (
        "Sr NO.,Name,Father Name,Contact,Village,Class,"
        "Opening Balance,Date,Paid Fess,Pending Fees,Mode,ERP"
    )
    sparse_1 = "1,,Mukesh,9996613930,,Nursery (U),25800,15-07-2026,22000,3800,Online,"
    sparse_2 = "2,Mayank,,,,Nursery (N),19500,10-08-2026,15000,4500,Cash,"
    parsed_sparse = parse_fee_workbook("\n".join([hdr, sparse_1, sparse_2]).encode("utf-8"))
    assert len(parsed_sparse["rows"]) == 2
    assert parsed_sparse["rows"][0]["student_name"] == ""
    assert parsed_sparse["rows"][0]["father_name"] == "Mukesh"
    assert parsed_sparse["rows"][1]["student_name"] == "Mayank"
    assert parsed_sparse["rows"][1]["phone"] == ""

    # Verify build_autofilled_fee_xlsx generates valid OpenXML .xlsx that round-trips cleanly
    autofilled_sample = [
        {
            "admission_no": "A26-44",
            "student_name": "Aahan",
            "father_name": "Mukesh",
            "phone": "9996613930",
            "village": "Jamal",
            "class_name": "Nursery",
            "section_name": "Uranus",
            "gross_amount": "25800.00",
            "concession_amount": "0.00",
            "misc_amount": "0.00",
            "net_amount": "25800.00",
            "paid_amount": "22000.00",
            "balance": "3800.00",
            "date_raw": "15-07-2026",
            "payment_mode": "Online",
            "erp_note": "",
            "auto_filled_fields": ["Admission No", "Name", "Village"],
        },
        {
            "admission_no": "A26-50",
            "student_name": "Arman",
            "father_name": "Ajit",
            "phone": "7988397988",
            "village": "Ludesar",
            "class_name": "Nursery",
            "section_name": "Neptune",
            "gross_amount": "25800.00",
            "concession_amount": "800.00",
            "misc_amount": "0.00",
            "net_amount": "25000.00",
            "paid_amount": "25000.00",
            "balance": "0.00",
            "date_raw": "18-04-2026 (12500) + 31/10/2026 (12500)",
            "payment_mode": "Online",
            "erp_note": "800 DISCOUNT",
            "auto_filled_fields": ["Admission No", "Contact"],
        },
    ]
    xlsx_bytes = build_autofilled_fee_xlsx(autofilled_sample, [])
    assert xlsx_bytes[:4] == b"PK\x03\x04"

    reparsed = parse_fee_workbook(xlsx_bytes)
    by_adm = {r["admission_no"]: r for r in reparsed["rows"]}
    assert set(by_adm.keys()) == {"A26-44", "A26-50"}
    assert by_adm["A26-44"]["student_name"] == "Aahan"
    assert by_adm["A26-44"]["father_name"] == "Mukesh"
    assert by_adm["A26-44"]["phone"] == "9996613930"
    assert by_adm["A26-44"]["village"] == "Jamal"
    assert by_adm["A26-44"]["class_name"] == "Nursery"
    assert by_adm["A26-44"]["section_name"] == "Uranus"
    assert by_adm["A26-44"]["net_amount"] == Decimal("25800.00")
    assert by_adm["A26-44"]["paid_amount"] == Decimal("22000.00")
    assert by_adm["A26-44"]["balance"] == Decimal("3800.00")

    assert by_adm["A26-50"]["concession_amount"] == Decimal("800.00")
    assert by_adm["A26-50"]["net_amount"] == Decimal("25000.00")
    assert by_adm["A26-50"]["paid_amount"] == Decimal("25000.00")
    assert by_adm["A26-50"]["balance"] == Decimal("0.00")


def test_format_unmatched_critical_alert_details() -> None:
    title, body = format_unmatched_critical_alert(
        unmatched_rows=[
            {
                "sheet": "FEE RECORD",
                "admission_no": "",
                "student_name": "Unknown Student",
                "father_name": "Unknown Father",
                "class_name": "5th (Neptune)",
                "net_amount": "25000.00",
                "paid_amount": "10000.00",
                "balance": "15000.00",
            }
        ],
        matched_count=730,
        source_label="upload:FEE_RECORD.xlsx",
        dry_run=True,
        sha256="abcdef1234567890",
    )
    assert "CRITICAL ALERT: 1 Unmatched Fee Record(s)" in title
    assert "Unknown Student" in body
    assert "Unknown Father" in body
    assert "5th (Neptune)" in body
    assert "[Ref SHA: abcdef1234]" in body
