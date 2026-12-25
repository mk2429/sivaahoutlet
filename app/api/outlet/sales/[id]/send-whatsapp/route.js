import { NextResponse } from "next/server";
import mongoose from "mongoose";
import connectDB from "../../../../../../lib/db";
import { hasOutletAccess } from "../../../../../../lib/outlet-auth";
import Sale from "../../../../../models/Sale";
import { uploadWhatsAppMedia, sendWhatsAppInvoice } from "@/lib/sivaahWhatsappService";

// WhatsApp invoice sirf bill par saved customer number par jayega.
// Client jo number bheje us par bharosa nahi — spam/abuse band.
export async function POST(request, { params }) {
  try {
    if (!(await hasOutletAccess())) {
      return NextResponse.json(
        { error: "Outlet PIN chahiye. /outlet-access par PIN daalo." },
        { status: 401 }
      );
    }
    const { id } = await params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: "Invalid invoice ID." }, { status: 400 });
    }

    await connectDB();
    const sale = await Sale.findById(id).lean();
    if (!sale) {
      return NextResponse.json({ error: "Invoice not found." }, { status: 404 });
    }
    if (sale.status === "cancelled") {
      return NextResponse.json(
        { error: "Cancelled bill WhatsApp par nahi bhejna." },
        { status: 409 }
      );
    }

    const customerPhone = String(sale.customerSnapshot?.whatsappNumber || "").replace(/\D/g, "");
    if (customerPhone.length < 10) {
      return NextResponse.json(
        { error: "Bill par customer ka sahi WhatsApp number nahi hai." },
        { status: 400 }
      );
    }

    const formData = await request.formData();
    const pdfFile = formData.get("file");
    if (!pdfFile) {
      return NextResponse.json(
        { error: "Invoice PDF file is required." },
        { status: 400 }
      );
    }

    const pdfBuffer = Buffer.from(await pdfFile.arrayBuffer());
    const filename = `${sale.billNumber || "Sivaah-Invoice"}.pdf`;

    const mediaId = await uploadWhatsAppMedia(pdfBuffer, filename);
    const waResponse = await sendWhatsAppInvoice({
      customerPhone,
      customerName: sale.customerSnapshot?.name || "Customer",
      invoiceNo: sale.billNumber,
      totalPaid: Number(sale.amountPaid) || 0,
      mediaId,
    });

    return NextResponse.json({
      success: true,
      mediaId,
      messageId: waResponse?.messages?.[0]?.id || null,
    });
  } catch (error) {
    console.error("[Send Invoice WhatsApp Error]:", error);
    return NextResponse.json(
      { error: error.message || "Failed to send invoice on WhatsApp." },
      { status: 500 }
    );
  }
}
