declare module "@acemir/cssom" {
  export class MediaList {
    length: number;
    get mediaText(): string;
    set mediaText(value: string);
    item(index: number): string | null;
  }

  export class CSSRuleList extends Array<CSSRule> {
    item(index: number): CSSRule | null;
  }

  export class StyleSheet {
    readonly type: string;
    readonly href: string | null;
    readonly ownerNode: object | null;
    readonly title: string | null;
    readonly parentStyleSheet: StyleSheet | null;
    get media(): MediaList;
    set media(value: MediaList | string);
    get disabled(): boolean;
    set disabled(value: boolean);
  }

  export class CSSRule {
    readonly parentRule: CSSRule | null;
    readonly parentStyleSheet: CSSStyleSheet | null;
    get cssText(): string;
  }

  export class CSSKeyframeRule extends CSSRule {}

  export class CSSKeyframesRule extends CSSRule {}

  export class CSSPropertyRule extends CSSRule {}

  export class CSSStyleRule extends CSSRule {}

  export class CSSGroupingRule extends CSSRule {
    get cssRules(): CSSRuleList;
  }

  export class CSSConditionRule extends CSSGroupingRule {}

  export class CSSMediaRule extends CSSConditionRule {
    get media(): MediaList;
  }

  export class CSSSupportsRule extends CSSConditionRule {
    conditionText: string;
  }

  export class CSSCounterStyleRule extends CSSRule {}

  export class CSSLayerBlockRule extends CSSGroupingRule {}

  export class CSSLayerStatementRule extends CSSRule {}

  export class CSSImportRule extends CSSRule {
    readonly href: string;
    readonly media: MediaList;
    readonly layerName: string | null;
    readonly supportsText: string | null;
    readonly styleSheet: CSSStyleSheet | null;
  }

  export class CSSPositionTryRule extends CSSRule {}

  export class CSSStyleSheet extends StyleSheet {
    readonly ownerRule: CSSRule | null;
    constructor(options?: { media?: string; disabled?: boolean });
    get cssRules(): CSSRuleList;
    get rules(): CSSRuleList;
    insertRule(rule: string, index?: number): number;
    deleteRule(index: number): void;
    replace(text: string): Promise<CSSStyleSheet>;
    replaceSync(text: string): void;
  }

  export function parse(
    text: string,
    options?: { styleSheet?: CSSStyleSheet; cssRules?: CSSRuleList },
  ): CSSStyleSheet;

  export function setCSSStyleDeclaration(type: new () => object): void;

  export function setOpaqueAtRule(
    parse: (
      text: string,
      context: "top" | "group" | "style",
      sheet: CSSStyleSheet,
    ) => CSSRule | null,
  ): void;
}
