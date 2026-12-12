const menus = document.querySelectorAll(".menu");



function closeMenus() {
    menus.forEach(menu => {
        menu.classList.remove("active");
        menu.querySelector(".menu-btn")
            .setAttribute("aria-expanded", "false");
    });
}

menus.forEach(menu => {
    const button = menu.querySelector(".menu-btn");

    button.setAttribute("aria-expanded", "false");

    button.addEventListener("click", () => {
        const wasOpen = menu.classList.contains("active");

        closeMenus();

        if (!wasOpen) {
            menu.classList.add("active");
            button.setAttribute("aria-expanded", "true");
        }
    });

    menu.addEventListener("mouseenter", () => {
        if (document.querySelector(".menu.active")) {
            closeMenus();

            menu.classList.add("active");
            button.setAttribute("aria-expanded", "true");
        }
    });
});

document.addEventListener("click", (event) => {
    if (!event.target.closest(".menu-btn")) {
        closeMenus();
    }
});

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
        closeMenus();
    }
});

document.getElementById("show-all")
    .addEventListener("click", () => {
        libraryFilter = "all";
        renderGames();
    });

document.getElementById("show-favourites")
    .addEventListener("click", () => {
        libraryFilter = "favourites";
        renderGames();
    });

    document.getElementById("toggle-sidebar")
    .addEventListener("click", () => {
        document.querySelector(".container")
            .classList.toggle("sidebar-hidden");
    });

document.getElementById("sort-asc")
    .addEventListener("click", () => {
        sortOrder = "asc";
        renderGames();
    });

document.getElementById("sort-desc")
    .addEventListener("click", () => {
        sortOrder = "desc";
        renderGames();
    });

document.getElementById("fullscreen")
    .addEventListener("click", async () => {
        try {
            if (!document.fullscreenElement) {
                await document.documentElement.requestFullscreen();
            } else {
                await document.exitFullscreen();
            }
        } catch (error) {
            console.error(error);
        }
    });

    document.getElementById("menu-add-game")
    .addEventListener("click", addGame);

document.getElementById("refresh-library")
    .addEventListener("click", () => {
        renderGames();
    });

document.getElementById("system-info")
    .addEventListener("click", async () => {
        try {
            const info = await invoke("get_system_info");
            alert(info);
        } catch (error) {
            alert(String(error));
        }
    });