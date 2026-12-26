import { Component, computed, signal } from "@angular/core";

@Component({
  selector: "counter-app",
  template: `
    <main>
      <h1>Angular</h1>
      <button class="count" (click)="count.set(count() + 1)">
        Count: {{ count() }}
      </button>
      <input class="name" [value]="name()" (input)="onInput($event)" />
      <p class="echo">Hello, {{ name() === "" ? "nobody" : name() }}</p>
      <ul>
        @for (item of items(); track item) {
          <li>Item {{ item }}</li>
        }
      </ul>
      <form (submit)="onSubmit($event)">
        <input name="who" value="Ada" />
        <button class="send">Send</button>
      </form>
      <p class="sent">Sent by {{ sent() }}</p>
    </main>
  `,
})
export class AppComponent {
  count = signal(0);
  name = signal("");
  sent = signal("nobody");
  items = computed(() =>
    Array.from({ length: this.count() }, (_, index) => index + 1),
  );

  onInput(event: Event): void {
    this.name.set((event.target as HTMLInputElement).value);
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    const form = new FormData(event.target as HTMLFormElement);
    this.sent.set(String(form.get("who")));
  }
}
