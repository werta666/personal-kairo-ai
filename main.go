package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/windows"

	"kairo/backend/kairoapp"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	cfg := kairoapp.DefaultConfig()
	desktop := NewDesktopApp(cfg)

	err := wails.Run(&options.App{
		Title:            "Kairo",
		Width:            1360,
		Height:           860,
		MinWidth:         1024,
		MinHeight:        680,
		Frameless:        true,
		BackgroundColour: &options.RGBA{R: 20, G: 20, B: 22, A: 255},
		// 开启原生文件拖放：可以从资源管理器把文件/文件夹拖进对话框，拿到绝对路径后归档并引用。
		DragAndDrop: &options.DragAndDrop{EnableFileDrop: true},
		AssetServer: &assetserver.Options{
			Assets: assets,
		},
		Windows: &windows.Options{
			DisableWindowIcon: true,
			Theme:             windows.Dark,
		},
		OnStartup:  desktop.startup,
		OnShutdown: desktop.shutdown,
		Bind: []interface{}{
			desktop,
		},
	})
	if err != nil {
		log.Fatal(err)
	}
}
