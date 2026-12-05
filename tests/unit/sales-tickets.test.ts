import { describe, expect, it } from "vitest";
import {
  DEFAULT_SALES_TICKET_STATUSES,
  SALES_TICKET_BASE_PARAMETERS,
  buildSalesTicketCustomFieldValues,
  buildSalesTicketParameters,
  findSalesStatus,
  parseSalesTicketFields,
  parseSalesTicketStatuses,
  validateSalesTicketSettingsInput,
} from "@/src/lib/sales-tickets";
import { BUILT_IN_BY_KEY } from "@/src/lib/tools/builtin-tools";
import { validateToolInput } from "@/src/lib/tools/tool-schema";

describe("UT-81 sales ticket tool, custom fields and custom statuses", () => {
  it("UT-81.01 registers create_sales_ticket requiring confirmation with basic + custom schema parameters", () => {
    const tool = BUILT_IN_BY_KEY.get("create_sales_ticket");
    expect(tool).toBeTruthy();
    expect(tool?.requiresConfirmation).toBe(true);
    expect(tool?.effect).toBe("WRITE");

    const customFields = parseSalesTicketFields([
      { label: "Delivery City", type: "string", required: true, options: ["Lahore", "Karachi"] },
      { label: "Gift Wrap", type: "boolean", required: false },
      { label: "product", type: "string", required: true }, // reserved base parameter key ignored
    ]);

    expect(customFields).toHaveLength(2);
    expect(customFields.map((f) => f.key)).toEqual(["delivery_city", "gift_wrap"]);

    const params = buildSalesTicketParameters(customFields);
    expect(params).toHaveLength(SALES_TICKET_BASE_PARAMETERS.length + 2);

    const missingCustom = validateToolInput(params, {
      product: "Wireless Earbuds",
      customer_name: "Ali Khan",
      customer_email: "ali@example.com",
    });
    expect(missingCustom.ok).toBe(false);

    const valid = validateToolInput(params, {
      product: "Wireless Earbuds",
      customer_name: "Ali Khan",
      customer_email: "ali@example.com",
      quantity: 3,
      delivery_city: "Lahore",
      gift_wrap: true,
    });
    expect(valid.ok).toBe(true);
  });

  it("UT-81.02 formats custom field values and confirmation summary cleanly", () => {
    const tool = BUILT_IN_BY_KEY.get("create_sales_ticket")!;
    const fields = parseSalesTicketFields([
      { key: "company_size", label: "Company Size", type: "integer", required: false },
      { key: "express_shipping", label: "Express Shipping", type: "boolean", required: false },
    ]);

    const captured = buildSalesTicketCustomFieldValues(
      {
        product: "Mechanical Keyboard",
        quantity: 2,
        estimated_value: "$258",
        company_size: 25,
        express_shipping: true,
      },
      fields,
    );

    expect(captured).toEqual([
      { key: "product", label: "Product / Service", value: "Mechanical Keyboard" },
      { key: "quantity", label: "Quantity", value: "2" },
      { key: "estimated_value", label: "Estimated Value", value: "$258" },
      { key: "company_size", label: "Company Size", value: "25" },
      { key: "express_shipping", label: "Express Shipping", value: "Yes" },
    ]);

    const summary = tool.summarize(
      {
        product: "Mechanical Keyboard",
        quantity: 2,
        customer_name: "Ali Khan",
        customer_email: "ali@example.com",
        customer_phone: "+923001234567",
      },
      {
        workspaceId: "ws_1",
        agentId: null,
        runId: null,
        step: 1,
        sessionId: null,
        ticketId: null,
        contactId: null,
        channel: "WEB_WIDGET",
        verifiedIdentity: false,
        customer: { name: null, email: null, phone: null },
        timeZone: "UTC",
        dryRun: false,
        triggeredBy: "MODEL",
      },
    );
    expect(summary).toContain('Create sales ticket for "2x Mechanical Keyboard"');
    expect(summary).toContain("ali@example.com");
  });

  it("UT-81.03 validates custom statuses, colors, mapped TicketStatus and settings errors", () => {
    const defaults = parseSalesTicketStatuses(null);
    expect(defaults).toEqual(DEFAULT_SALES_TICKET_STATUSES);

    const matched = findSalesStatus(defaults, "quote sent");
    expect(matched?.ticketStatus).toBe("IN_PROGRESS");

    const invalidEmpty = validateSalesTicketSettingsInput({ statuses: [] });
    expect(invalidEmpty.ok).toBe(false);

    const invalidReservedField = validateSalesTicketSettingsInput({
      fields: [{ label: "reason", type: "string" }],
    });
    expect(invalidReservedField.ok).toBe(false);

    const valid = validateSalesTicketSettingsInput({
      fields: [{ label: "Delivery Address", type: "string", required: true }],
      statuses: [
        { label: "Custom Review", color: "#8b5cf6", ticketStatus: "IN_PROGRESS" },
        { label: "Won", color: "#22c55e", ticketStatus: "RESOLVED" },
      ],
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.fields).toHaveLength(1);
      expect(valid.statuses).toHaveLength(2);
      expect(valid.statuses?.[0]?.key).toBe("custom_review");
    }
  });
});
