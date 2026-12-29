const form = document.getElementById("adminLoginForm");

form.addEventListener("submit", function (event) {
    event.preventDefault();

    const formData = new FormData(form);

    const registrationData = Object.fromEntries(formData.entries());
    console.log(registrationData);
    console.log(registrationData.email);

    form.reset();
});


