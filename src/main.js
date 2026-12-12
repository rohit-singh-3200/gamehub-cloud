const { invoke } = window.__TAURI__.core;

let games = [];
let selectedGame = null;
let libraryFilter = "all";
let sortOrder = "default";

const playButton = document.getElementById("play-game");
const favouriteButton = document.getElementById("favourite-game");

// System information
async function getSystemInfo() {
    console.log(await invoke("get_system_info"));
}

getSystemInfo();

// Add game
async function addGame() {
    try {
        const result = await invoke("add_game");

        if (!result) return;

        const [id, name] = result;

        const game = {
            id,
            name,
            favourite: false
        };

        games.push(game);

        selectGame(game);

    } catch (error) {
        alert(String(error));
    }
}

// Select game
function selectGame(game) {
    selectedGame = game;

    document.getElementById("game-title").textContent =
        game.name;

    playButton.disabled = false;

    updateFavouriteButton();
    renderGames();
}

// Render library
// Create individual game item
function createGameItem(game) {
    const li = document.createElement("li");

    li.textContent = game.name;

    if (selectedGame?.id === game.id) {
        li.classList.add("selected");
    }

    li.addEventListener("click", () => {
        selectGame(game);
    });

    return li;
}

// Render game library
function renderGames() {
    const gameList = document.getElementById("game-list");
    const favouritesList = document.getElementById("favourites-list");
    const gameCount = document.getElementById("game-count");

    const query = document.getElementById("search")
        .value.trim().toLowerCase();

    // Clear existing lists
    gameList.replaceChildren();
    favouritesList.replaceChildren();

    // Search games
    let filteredGames = games.filter(game =>
        game.name.toLowerCase().includes(query)
    );

    // Filter by favourites
    if (libraryFilter === "favourites") {
        filteredGames = filteredGames.filter(game =>
            game.favourite
        );
    }

    // Sort alphabetically
    if (sortOrder === "asc") {
        filteredGames.sort((a, b) =>
            a.name.localeCompare(b.name)
        );
    }

    // Sort in reverse alphabetical order
    if (sortOrder === "desc") {
        filteredGames.sort((a, b) =>
            b.name.localeCompare(a.name)
        );
    }

    // Manage sidebar headings
    const favouritesHeading = favouritesList.previousElementSibling;
    const installedHeading = gameList.previousElementSibling;

    if (libraryFilter === "favourites") {
        favouritesHeading.hidden = true;
        installedHeading.textContent = "Favourites";
    } else {
        favouritesHeading.hidden = false;
        installedHeading.textContent = "Installed";
    }

    // Render favourites section
    if (libraryFilter === "all") {
        const favourites = filteredGames.filter(game =>
            game.favourite
        );

        favourites.forEach(game => {
            favouritesList.appendChild(createGameItem(game));
        });
    }

    // Render main game list
    filteredGames.forEach(game => {
        gameList.appendChild(createGameItem(game));
    });

    // Handle empty results
    if (filteredGames.length === 0) {
        const message = document.createElement("li");

        message.classList.add("empty-message");

        if (query !== "") {
            message.textContent = "No games found";
        } else if (libraryFilter === "favourites") {
            message.textContent = "No favourite games";
        } else {
            message.textContent = "No games added";
        }

        gameList.appendChild(message);
    }

    // Update total game count
    gameCount.textContent =
        `${games.length} ${games.length === 1 ? "game" : "games"}`;
}

// Launch game
async function launchGame() {
    if (!selectedGame) return;

    try {
        playButton.disabled = true;
        playButton.textContent = "Launching...";

        await invoke("launch_game", {
            id: selectedGame.id
        });

    } catch (error) {
        alert(String(error));
    } finally {
        playButton.disabled = false;
        playButton.textContent = "▶ Play";
    }
}

function toggleFavourite() {
    if (!selectedGame) return;

    selectedGame.favourite = !selectedGame.favourite;

    updateFavouriteButton();
    renderGames();
}

function updateFavouriteButton() {
    if (!selectedGame) {
        favouriteButton.disabled = true;
        return;
    }

    favouriteButton.disabled = false;

    const isFavourite = selectedGame.favourite;

    favouriteButton.textContent = isFavourite ? "★" : "☆";

    favouriteButton.classList.toggle("active", isFavourite);

    favouriteButton.setAttribute(
        "aria-pressed",
        String(isFavourite)
    );

    favouriteButton.title = isFavourite
        ? "Remove from favourites"
        : "Add to favourites";
}

function createGameItem(game) {
    const li = document.createElement("li");

    li.textContent = game.name;

    if (selectedGame?.id === game.id) {
        li.classList.add("selected");
    }

    li.addEventListener("click", () => {
        selectGame(game);
    });

    return li;
}

// Event listeners
document.getElementById("add-game")
    .addEventListener("click", addGame);

playButton.addEventListener("click", launchGame);

document.getElementById("search")
    .addEventListener("input", renderGames);

favouriteButton.addEventListener("click", toggleFavourite);

renderGames();