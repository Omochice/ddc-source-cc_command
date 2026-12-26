import { describe, it } from "jsr:@std/testing@1.0.21/bdd";
import { dedent } from "jsr:@std/text@1.1.0/unstable-dedent";
import { expect } from "jsr:@std/expect@1.0.20";
import { parseFrontmatter } from "./mod.ts";

describe("parseFrontmatter", () => {
  describe("with valid YAML frontmatter (parsed by std)", () => {
    it("returns a plain string description", () => {
      const text = dedent`
        ---
        description: hello
        ---
        body
      `;
      expect(parseFrontmatter(text).description).toBe("hello");
    });

    it("returns a literal block scalar with its trailing newline", () => {
      const text = dedent`
        ---
        description: |
          foo
          bar
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("foo\nbar\n");
    });

    it("returns a folded block scalar joined with spaces", () => {
      const text = dedent`
        ---
        description: >
          foo
          bar
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("foo bar\n");
    });

    it("returns a quoted string with quotes stripped", () => {
      const text = dedent`
        ---
        description: "with: colon"
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("with: colon");
    });

    it("returns empty when frontmatter has no description", () => {
      const text = dedent`
        ---
        name: foo
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("");
    });

    it("returns empty when description is not a string", () => {
      const text = dedent`
        ---
        description:
          - a
          - b
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("");
    });

    it("returns empty when text has no frontmatter", () => {
      expect(parseFrontmatter("just a body, no frontmatter").description).toBe(
        "",
      );
    });
  });

  describe("name", () => {
    it("returns the name alongside the description", () => {
      const text = dedent`
        ---
        name: deploy
        description: ship it
        ---
      `;
      expect(parseFrontmatter(text)).toEqual({
        name: "deploy",
        description: "ship it",
        userInvocable: true,
      });
    });

    it("returns empty when name is not a string", () => {
      const text = dedent`
        ---
        name: 42
        ---
      `;
      expect(parseFrontmatter(text).name).toBe("");
    });

    it("recovers the name via fallback when another field has invalid YAML", () => {
      const text = dedent`
        ---
        name: deploy
        argument-hint: [a] [b]
        ---
      `;
      expect(parseFrontmatter(text).name).toBe("deploy");
    });

    it("returns empty when there is no frontmatter", () => {
      expect(parseFrontmatter("body").name).toBe("");
    });
  });

  describe("with invalid YAML frontmatter (handled by fallback)", () => {
    it("recovers a plain description when another field has invalid YAML", () => {
      const text = dedent`
        ---
        description: Validate implementation
        allowed-tools: Bash, Glob, Grep, Read, LS
        argument-hint: [feature-name] [task-numbers]
        ---
      `;
      expect(parseFrontmatter(text).description).toBe(
        "Validate implementation",
      );
    });

    it("recovers a literal block description (`|`) past an invalid field", () => {
      const text = dedent`
        ---
        description: |
          foo
          bar
        argument-hint: [a] [b]
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("foo\nbar\n");
    });

    it("recovers a folded block description (`>`) past an invalid field", () => {
      const text = dedent`
        ---
        description: >
          foo
          bar
        argument-hint: [a] [b]
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("foo bar\n");
    });

    it("strips surrounding double quotes", () => {
      const text = dedent`
        ---
        description: "quoted value"
        argument-hint: [a] [b]
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("quoted value");
    });

    it("strips surrounding single quotes", () => {
      const text = dedent`
        ---
        description: 'quoted value'
        argument-hint: [a] [b]
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("quoted value");
    });

    it("returns empty when fallback value is a YAML boolean", () => {
      const text = dedent`
        ---
        description: true
        argument-hint: [a] [b]
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("");
    });

    it("returns empty when fallback value is a YAML integer", () => {
      const text = dedent`
        ---
        description: 123
        argument-hint: [a] [b]
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("");
    });

    it("returns empty when fallback value is YAML null", () => {
      const text = dedent`
        ---
        description: null
        argument-hint: [a] [b]
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("");
    });

    it("returns empty when fallback value is empty (YAML null)", () => {
      const text = dedent`
        ---
        description:
        argument-hint: [a] [b]
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("");
    });

    it("returns empty when fallback finds no description line", () => {
      const text = dedent`
        ---
        argument-hint: [a] [b]
        allowed-tools: Bash
        ---
      `;
      expect(parseFrontmatter(text).description).toBe("");
    });
  });
});

describe("parseFrontmatter userInvocable", () => {
  it("is true when no frontmatter is present", () => {
    expect(parseFrontmatter("body").userInvocable).toBe(true);
  });

  it("is true when the field is not declared", () => {
    const text = dedent`
      ---
      name: foo
      ---
    `;
    expect(parseFrontmatter(text).userInvocable).toBe(true);
  });

  it("is true when set to true", () => {
    const text = dedent`
      ---
      user-invocable: true
      ---
    `;
    expect(parseFrontmatter(text).userInvocable).toBe(true);
  });

  for (const value of ["false", "False", "no", "NO", "off", "0", '"false"']) {
    it(`is false when set to ${value}`, () => {
      const text = dedent`
        ---
        user-invocable: ${value}
        ---
      `;
      expect(parseFrontmatter(text).userInvocable).toBe(false);
    });
  }

  it("is true for an unrecognized value", () => {
    const text = dedent`
      ---
      user-invocable: maybe
      ---
    `;
    expect(parseFrontmatter(text).userInvocable).toBe(true);
  });

  it("is false even when a sibling line breaks the YAML parser", () => {
    const text = dedent`
      ---
      argument-hint: [a] [b]
      user-invocable: false
      ---
    `;
    expect(parseFrontmatter(text).userInvocable).toBe(false);
  });
});
