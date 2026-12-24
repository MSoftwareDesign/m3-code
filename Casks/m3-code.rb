cask "m3-code" do
  version "0.1.44"
  sha256 "30ae6c34d1b28d4cb004c9f55f85ae4e67b011eb210c96496ed28879d3785f16"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
