cask "m3-code" do
  version "0.1.16"
  sha256 "84876d86118e0c475b25d5d09a72ba0ee5df5801be212099cad6230fdb33f018"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
