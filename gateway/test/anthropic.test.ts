import { describe, expect, it } from "vitest";
import { mapStopReason, translateRequest } from "../src/providers/anthropic.js";

describe("translateRequest", () => {
  it("moves system messages to the system field and keeps turns", () => {
    const t = translateRequest({
      model: "auto",
      messages: [
        { role: "system", content: "Légy tömör." },
        { role: "developer", content: "Magyarul válaszolj." },
        { role: "user", content: "Szia" },
        { role: "assistant", content: "Szia!" },
        { role: "user", content: "Mi a főváros?" },
      ],
    });
    expect(t.system).toBe("Légy tömör.\n\nMagyarul válaszolj.");
    expect(t.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("converts data-URL images and PDFs", () => {
    const t = translateRequest({
      model: "auto",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Mi ez?" },
            { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
            { type: "file", file: { file_data: "data:application/pdf;base64,BBBB", filename: "a.pdf" } },
          ],
        },
      ],
    });
    const blocks = t.messages[0]!.content as Array<Record<string, any>>;
    expect(blocks[1]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } });
    expect(blocks[2]!.type).toBe("document");
  });

  it("maps tool calls and tool results", () => {
    const t = translateRequest({
      model: "auto",
      tools: [{ type: "function", function: { name: "weather", parameters: { type: "object", properties: { city: { type: "string" } } } } }],
      tool_choice: "required",
      messages: [
        { role: "user", content: "Milyen idő van?" },
        { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "weather", arguments: '{"city":"Budapest"}' } }] },
        { role: "tool", tool_call_id: "c1", content: "12 fok" },
      ],
    });
    expect(t.tools?.[0]?.name).toBe("weather");
    expect(t.toolChoice).toEqual({ type: "auto" });
    expect((t.messages[1]!.content as any[])[0]).toEqual({ type: "tool_use", id: "c1", name: "weather", input: { city: "Budapest" } });
    expect((t.messages[2]!.content as any[])[0]).toEqual({ type: "tool_result", tool_use_id: "c1", content: "12 fok" });
  });

  it("starts with a user turn even if history does not", () => {
    const t = translateRequest({ model: "auto", messages: [{ role: "assistant", content: "Üdv!" }] });
    expect(t.messages[0]!.role).toBe("user");
  });

  it("maps stop reasons", () => {
    expect(mapStopReason("end_turn")).toBe("stop");
    expect(mapStopReason("max_tokens")).toBe("length");
    expect(mapStopReason("tool_use")).toBe("tool_calls");
    expect(mapStopReason("refusal")).toBe("content_filter");
  });
});
