# Markly 🎯

> **SVG annotation tool for UI/UX workflows**  
> Automate the tedious process of adding numbered red boxes to design mockups and documentation.

[![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-20232A?style=flat&logo=react&logoColor=61DAFB)](https://reactjs.org/)
[![Vite](https://img.shields.io/badge/Vite-646CFF?style=flat&logo=vite&logoColor=white)](https://vitejs.dev/)

## 🚀 Quick Start

```bash
# Clone the repository
git clone https://github.com/your-username/markly.git
cd markly

# Install dependencies
pnpm install

# Start development server
pnpm dev
```

Open [http://localhost:5173](http://localhost:5173) in your browser.

## 🎯 Problem & Solution

**Problem:**
- Manually adding red boxes and numbers to UI mockups is time-consuming
- Excel/PowerPoint annotation workflows are inefficient
- Renumbering annotations after changes requires tedious manual work

**Solution:**
- Paste SVG from Figma → Click elements → Auto-generate numbered annotations
- Export as PNG for documentation
- Streamline design review and specification workflows

## ✨ Features

- ✅ **SVG Import**: Paste SVG code directly (Figma "Copy as SVG" compatible)
- ✅ **Click-to-Annotate**: Click any SVG element to add numbered red boxes
- ✅ **Auto-Detection**: Automatically detects clickable elements (rect, circle, path, text, etc.)
- ✅ **Delete Annotations**: Select and delete with Del key or clear all
- ✅ **TypeScript**: Full type safety for reliable development
- 🚧 **PNG Export**: Export annotated designs (coming soon)
- 🚧 **Smart Reordering**: Auto-renumber by reading order (top→bottom, left→right)

## 🎨 Use Cases

- **UI/UX Designers**: Annotate screen designs for client reviews
- **Product Managers**: Create numbered specification documents
- **Engineers**: Mark UI components for implementation discussions
- **Technical Writers**: Add callouts to user manuals and guides

## 🛠️ Tech Stack

- **Frontend**: React 19 + TypeScript
- **Build Tool**: Vite 7
- **Styling**: CSS (minimal dependencies)
- **Graphics**: SVG manipulation + Canvas API

## 🧑‍💻 Development

```bash
# Development
pnpm dev

# Build for production
pnpm build

# Preview production build
pnpm preview

# Lint code
pnpm lint
```

## 📋 Roadmap

- [ ] PNG/JPEG export functionality
- [ ] Drag-and-drop SVG file upload
- [ ] Annotation styles customization (colors, fonts)
- [ ] Undo/Redo functionality
- [ ] Keyboard shortcuts
- [ ] Multi-page annotation support
- [ ] Collaboration features

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the project
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- Built with [Vite](https://vitejs.dev/) for lightning-fast development
- Inspired by the need to streamline design annotation workflows
- Thanks to the React and TypeScript communities
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      // Other configs...
      // Enable lint rules for React
      reactX.configs['recommended-typescript'],
      // Enable lint rules for React DOM
      reactDom.configs.recommended,
    ],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.node.json', './tsconfig.app.json'],
        tsconfigRootDir: import.meta.dirname,
      },
      // other options...
    },
  },
])
```
