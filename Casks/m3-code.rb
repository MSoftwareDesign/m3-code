cask "m3-code" do
  version "0.1.97"
  sha256 "7e0822a4f83704eddff99496342f560c5d192eca96bafcc36ccff5c0ae3526a7"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
