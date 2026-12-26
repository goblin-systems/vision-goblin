import { describe, expect, it } from "vitest";
import { classifyOpenAiModel, getOpenAiModelDisplayName, OPENAI_MODEL_HINTS } from "./modelHints";

describe("modelHints", () => {
  // ─── classifyOpenAiModel ────────────────────────────────────────────

  describe("classifyOpenAiModel", () => {
    it("classifies gpt-image-1 for every OpenAI-supported family", () => {
      expect(classifyOpenAiModel("gpt-image-1")).toEqual(["segmentation", "inpainting", "enhancement", "generation", "captioning", "text-replacement"]);
    });

    it("classifies gpt-image-1-hd for every OpenAI-supported family (prefix match)", () => {
      expect(classifyOpenAiModel("gpt-image-1-hd")).toEqual(["segmentation", "inpainting", "enhancement", "generation", "captioning", "text-replacement"]);
    });

    it("classifies newer gpt-image variants for every OpenAI-supported family", () => {
      expect(classifyOpenAiModel("gpt-image-2")).toEqual(["segmentation", "inpainting", "enhancement", "generation", "captioning", "text-replacement"]);
      expect(classifyOpenAiModel("gpt-image-1.5")).toEqual(["segmentation", "inpainting", "enhancement", "generation", "captioning", "text-replacement"]);
    });

    it("classifies chatgpt-image-latest for every OpenAI-supported family", () => {
      expect(classifyOpenAiModel("chatgpt-image-latest")).toEqual(["segmentation", "inpainting", "enhancement", "generation", "captioning", "text-replacement"]);
    });

    it("classifies dall-e-3 for every OpenAI-supported family", () => {
      expect(classifyOpenAiModel("dall-e-3")).toEqual(["segmentation", "inpainting", "enhancement", "generation", "captioning", "text-replacement"]);
    });

    it("classifies dall-e-2 for every OpenAI-supported family", () => {
      expect(classifyOpenAiModel("dall-e-2")).toEqual(["segmentation", "inpainting", "enhancement", "generation", "captioning", "text-replacement"]);
    });

    it("does not classify gpt-4o as an image model", () => {
      expect(classifyOpenAiModel("gpt-4o")).toEqual([]);
    });

    it("does not classify gpt-4o-mini as an image model", () => {
      expect(classifyOpenAiModel("gpt-4o-mini")).toEqual([]);
    });

    it("does not classify OpenAI audio, realtime, or transcribe variants as vision models", () => {
      expect(classifyOpenAiModel("gpt-4o-transcribe")).toEqual([]);
      expect(classifyOpenAiModel("gpt-4o-mini-transcribe")).toEqual([]);
      expect(classifyOpenAiModel("gpt-4o-realtime-preview")).toEqual([]);
    });

    it("does not classify gpt-4.1-mini as an image model", () => {
      expect(classifyOpenAiModel("gpt-4.1-mini")).toEqual([]);
    });

    it("does not classify gpt-4-turbo as an image model", () => {
      expect(classifyOpenAiModel("gpt-4-turbo")).toEqual([]);
    });

    it("does not classify gpt-4-vision-preview as an image model", () => {
      expect(classifyOpenAiModel("gpt-4-vision-preview")).toEqual([]);
    });

    it("classifies gpt-3.5-turbo as empty (no image capabilities)", () => {
      expect(classifyOpenAiModel("gpt-3.5-turbo")).toEqual([]);
    });

    it("classifies exact gpt-4 as empty (text-only)", () => {
      expect(classifyOpenAiModel("gpt-4")).toEqual([]);
    });

    it("returns empty array for unknown model", () => {
      expect(classifyOpenAiModel("some-custom-model")).toEqual([]);
    });

    it("returns first matching hint (gpt-4o before gpt-4$)", () => {
      // gpt-4o matches the gpt-4o pattern, NOT the gpt-4$ exact pattern
      const result = classifyOpenAiModel("gpt-4o");
      expect(result).toEqual([]);
    });
  });

  // ─── getOpenAiModelDisplayName ──────────────────────────────────────

  describe("getOpenAiModelDisplayName", () => {
    it("returns display name for gpt-image-1", () => {
      expect(getOpenAiModelDisplayName("gpt-image-1")).toBe("GPT Image 1");
    });

    it("returns generic display name for newer gpt-image variants", () => {
      expect(getOpenAiModelDisplayName("gpt-image-2")).toBe("GPT Image");
    });

    it("returns display name for chatgpt-image-latest", () => {
      expect(getOpenAiModelDisplayName("chatgpt-image-latest")).toBe("ChatGPT Image");
    });

    it("returns display name for gpt-4o variant", () => {
      expect(getOpenAiModelDisplayName("gpt-4o-mini")).toBe("GPT-4o");
    });

    it("returns display name for dall-e-3", () => {
      expect(getOpenAiModelDisplayName("dall-e-3")).toBe("DALL-E 3");
    });

    it("returns display name for gpt-4.1 variant", () => {
      expect(getOpenAiModelDisplayName("gpt-4.1-mini")).toBe("GPT-4.1");
    });

    it("returns raw model ID when no hint matches", () => {
      expect(getOpenAiModelDisplayName("custom-model-v2")).toBe("custom-model-v2");
    });

    it("returns raw model ID when hint matches but has no displayName", () => {
      expect(getOpenAiModelDisplayName("gpt-4-turbo-preview")).toBe("gpt-4-turbo-preview");
    });
  });

  // ─── OPENAI_MODEL_HINTS structure ──────────────────────────────────

  describe("OPENAI_MODEL_HINTS", () => {
    it("is a non-empty readonly array", () => {
      expect(OPENAI_MODEL_HINTS.length).toBeGreaterThan(0);
    });

    it("every hint has a pattern and capabilities array", () => {
      for (const hint of OPENAI_MODEL_HINTS) {
        expect(hint.pattern).toBeDefined();
        expect(Array.isArray(hint.capabilities)).toBe(true);
      }
    });
  });
});
