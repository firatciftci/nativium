import "./signup.css";

const form = document.querySelector("form")!;
const status = document.querySelector("p")!;

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(form);
  status.textContent = `Booked for ${data.get("guests")} on ${data.get("date")}`;
});
