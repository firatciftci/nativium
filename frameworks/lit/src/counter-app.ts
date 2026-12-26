import { html, LitElement } from "lit";

class CounterApp extends LitElement {
  static override properties = {
    count: { state: true },
    name: { state: true },
    sent: { state: true },
  };

  declare count: number;
  declare name: string;
  declare sent: string;

  constructor() {
    super();
    this.count = 0;
    this.name = "";
    this.sent = "nobody";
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
        <form
          @submit=${(event: SubmitEvent) => {
            event.preventDefault();
            const form = new FormData(event.target as HTMLFormElement);
            this.sent = String(form.get("who"));
          }}
        >
          <input name="who" value="Ada" />
          <button class="send">Send</button>
        </form>
        <p class="sent">Sent by ${this.sent}</p>
      </main>
    `;
  }
}

customElements.define("counter-app", CounterApp);
