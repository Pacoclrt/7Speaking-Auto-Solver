<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-2.1-6366f1">
  <img alt="Chrome" src="https://img.shields.io/badge/Chrome-extension-4285F4?logo=googlechrome&logoColor=white">
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-10b981">
  <img alt="Sans clé API" src="https://img.shields.io/badge/cl%C3%A9%20API-aucune-64748b">
</p>

# ⚡ 7Speaking Auto Solver

**7Speaking Auto Solver** est une extension Chrome pour la plateforme **7Speaking**. Elle ajoute un petit panneau flottant (HUD) en haut à droite de la page des quiz.

- 🖱️ **un panneau déplaçable**, qui se ferme en une petite bulle ⚡ ;
- 📊 **la progression** du quiz et un statut clair (en attente, prêt, erreur) ;
- ⏱️ **une pause réglable** entre deux questions, avec compte à rebours ;

Aucune clé API, aucun compte, aucun serveur externe : tout se passe dans ton navigateur.

---

## 📥 Installation (2 minutes)

### Étape 1 : télécharger l'extension

**Option A, la plus simple : le ZIP**

1. En haut de cette page GitHub, clique sur le bouton vert **`<> Code`**.
2. Clique sur **Download ZIP** (*Télécharger le ZIP*).
3. Ouvre ton dossier **Téléchargements** et dézippe `7Speaking-Auto-Solver-main.zip` :
   - sur Windows : clic droit sur le ZIP → **Extraire tout…** → **Extraire** ;
   - sur Mac : double-clic sur le ZIP.
4. Tu obtiens un dossier **`7Speaking-Auto-Solver-main`**. Range-le dans un endroit où tu ne le supprimeras pas (par exemple *Documents*) : Chrome en a besoin en permanence.

**Option B : avec Git**

```bash
git clone https://github.com/Pacoclrt/7Speaking-Auto-Solver.git
```

### Étape 2 : l'ajouter à Chrome

1. Dans la barre d'adresse de Chrome, tape **`chrome://extensions`** puis **Entrée**.
2. En haut à droite, active **Mode développeur**.
3. Clique sur **Charger l'extension non empaquetée**.
4. Sélectionne le dossier **`7Speaking-Auto-Solver-main`** (ou `7Speaking-Auto-Solver` avec Git), celui qui contient `manifest.json`, puis clique sur **Sélectionner**.

C'est prêt : le panneau apparaît sur [user.7speaking.com](https://user.7speaking.com/). 🎉

> Fonctionne aussi sur les navigateurs basés sur Chromium (Edge, Brave, Opera).

---

## ✨ Nouveautés v2.1

- **Panneau déplaçable** : glisse l'en-tête, la position est gardée (double-clic pour le replacer).
- **Fermer / rouvrir** : bouton ✕ ou `Échap`, puis la bulle ⚡ pour le rouvrir ; raccourci `Alt + S`. L'état est gardé d'une page à l'autre.
- **Statut visible** sur le panneau et sur la bulle (point vert = prêt, rouge = erreur).
- **Thème clair / sombre** (🌓), qui suit celui de l'ordinateur par défaut.
- **Petit écran** : le panneau se place en bas, en pleine largeur.
- **Isolé du site** (Shadow DOM) : le style de 7Speaking ne le déforme plus.

## 🔄 Mettre à jour

- **ZIP** : retélécharge le ZIP, remplace l'ancien dossier, puis clique sur **↻** sous l'extension dans `chrome://extensions`.
- **Git** : lance `git pull` dans le dossier, puis clique sur **↻**.

Actualise ensuite la page 7Speaking (**F5**).

## ❓ Problèmes fréquents

| Problème | Solution |
|---|---|
| « Manifest file is missing » | Tu as sélectionné le mauvais dossier : choisis celui qui contient `manifest.json`. |
| Le panneau n'apparaît pas | Il est peut-être fermé : clique sur la bulle ⚡ en bas à droite, ou fais `Alt + S`. Sinon, actualise la page (**F5**). |
| Le panneau est hors de l'écran | Double-clic sur son en-tête pour le remettre à sa place. |
| L'extension est grisée après un redémarrage | Chrome a désactivé le mode développeur : réactive-le dans `chrome://extensions`. |

---

<details>
<summary><b>🛠️ Détails techniques</b></summary>

### Fichiers

```
7Speaking-Auto-Solver/
├── manifest.json   # Extension Chrome (Manifest V3)
└── injector.js     # Script injecté dans la page : lecture du quiz et panneau HUD
```

### Fonctionnement

- Script de contenu injecté au chargement (`document_start`) dans le contexte de la page (`world: MAIN`), uniquement sur `https://user.7speaking.com/*`.
- Aucune permission Chrome demandée en plus de l'accès à ce domaine.
- Panneau dans un Shadow DOM ; préférences (position, ouvert/fermé, thème, pause) dans le `localStorage` du site.

### Confidentialité

L'extension n'envoie aucune donnée ailleurs : pas de serveur, pas d'IA, pas de statistiques. Elle n'enregistre que les réglages du panneau, dans ton navigateur.

</details>

---

Projet personnel à but pédagogique, **non affilié** à 7Speaking. Son utilisation peut être contraire aux conditions d'utilisation de la plateforme ou au règlement de ton établissement : tu en es seul responsable.
