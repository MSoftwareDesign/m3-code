cask "m3-code" do
  version "0.1.67"
  sha256 "0bc91e20954ef087dd3af5a260211da95e4efc00bf27b8f0b7af8d2a105eee4a"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
