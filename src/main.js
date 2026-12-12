const { invoke } = window.__TAURI__.core;

let games = [];
let selectedGame = null;

const playButton = document.getElementById("play-game");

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

    renderGames();
}

// Render library
function renderGames() {
    const gameList = document.getElementById("game-list");

    gameList.replaceChildren();

    games.forEach(game => {
        const li = document.createElement("li");

        li.textContent = game.name;

        if (selectedGame?.id === game.id) {
            li.classList.add("selected");
        }

        li.addEventListener("click", () => {
            selectGame(game);
        });

        gameList.appendChild(li);
    });

    document.getElementById("game-count").textContent =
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

// Event listeners
document.getElementById("add-game")
    .addEventListener("click", addGame);

playButton.addEventListener("click", launchGame);