cask "m3-code" do
  version "0.1.71"
  sha256 "0ed841a8533fa5773ebaed54bef8e6c063a133ef79d3de74f59e96d29608f61c"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
