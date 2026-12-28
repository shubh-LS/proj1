const form = document.getElementById("registration-form");

form.addEventListener("submit", function (event) {
    event.preventDefault();

    const formData = new FormData(form);

    const registrationData = Object.fromEntries(formData.entries());
    console.log(registrationData);

    form.reset();
});

