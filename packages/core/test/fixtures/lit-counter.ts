import { css, html, LitElement } from "lit";

export class LitCounter extends LitElement {
  static override properties = { count: { type: Number, reflect: true } };

  static override styles = css`
    :host {
      display: block;
      padding: 4px;
    }
    button {
      width: 120px;
      height: 30px;
    }
    ::slotted(span) {
      color: rgb(0, 128, 0);
    }
  `;

  declare count: number;

  constructor() {
    super();
    this.count = 0;
  }

  override render(): unknown {
    const increment = (): void => {
      this.count += 1;
      this.dispatchEvent(
        new CustomEvent("counted", {
          detail: this.count,
          bubbles: true,
          composed: true,
        }),
      );
    };
    return html`<button part="button" @click=${increment}>
        Count ${this.count}</button
      ><slot></slot>`;
  }
}

customElements.define("lit-counter", LitCounter);
