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
    </main>
  `,
})
export class AppComponent {
  count = signal(0);
  name = signal("");
  items = computed(() =>
    Array.from({ length: this.count() }, (_, index) => index + 1),
  );

  onInput(event: Event): void {
    this.name.set((event.target as HTMLInputElement).value);
  }
}
