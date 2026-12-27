cask "m3-code" do
  version "0.1.61"
  sha256 "8cd8c134b18d6e0c8664e98b10d78d2a223da64eff12ad8e4087fc6fdecb8b47"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
