cask "m3-code" do
  version "0.1.58"
  sha256 "cae9ee2055f6e74a1d130fee0a3d94676a4a15c71d8943848fe31774cff36b57"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
