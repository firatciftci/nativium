import { html, LitElement } from "lit";

class CounterApp extends LitElement {
  static override properties = {
    count: { state: true },
    name: { state: true },
  };

  declare count: number;
  declare name: string;

  constructor() {
    super();
    this.count = 0;
    this.name = "";
  }

  override render() {
    return html`
      <main>
        <h1>Lit</h1>
        <button class="count" @click=${() => this.count++}>
          Count: ${this.count}
        </button>
        <input
          class="name"
          .value=${this.name}
          @input=${(event: InputEvent) => {
            this.name = (event.target as HTMLInputElement).value;
          }}
        />
        <p class="echo">Hello, ${this.name === "" ? "nobody" : this.name}</p>
        <ul>
          ${Array.from(
            { length: this.count },
            (_, index) => html`<li>Item ${index + 1}</li>`,
          )}
        </ul>
      </main>
    `;
  }
}

customElements.define("counter-app", CounterApp);
